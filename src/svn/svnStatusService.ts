'use strict';
import * as vscode from 'vscode';
import * as path from 'path';
import { XMLParser } from 'fast-xml-parser';
import { SvnCli } from './svnCli';
import { SvnEntry, SvnStatusKind } from './svnStatus.types';
import { pathKey } from '../util/pathKey';

export class SvnStatusService implements vscode.Disposable {
    private static readonly debounceMsConst = 300;
    private static readonly defaultIntervalSecondsConst = 30;

    private readonly cli: SvnCli;
    private readonly log: (message: string) => void;
    private readonly parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@' });

    private readonly entriesByFolder = new Map<string, SvnEntry[]>();
    private readonly kindByPath = new Map<string, SvnStatusKind>();
    private readonly pathByKey = new Map<string, string>();
    private readonly containerKinds = new Map<string, SvnStatusKind>();
    private readonly failedFolders = new Set<string>();
    private readonly unknownItems = new Set<string>();

    private readonly onDidChangeEmitter = new vscode.EventEmitter<vscode.Uri[]>();
    public readonly onDidChange = this.onDidChangeEmitter.event;

    private readonly disposables: vscode.Disposable[] = [];
    private debounceTimer: NodeJS.Timeout | undefined;
    private intervalTimer: NodeJS.Timeout | undefined;
    private scanning = false;
    private rescanQueued = false;

    constructor(cli: SvnCli, log: (message: string) => void) {
        this.cli = cli;
        this.log = log;
    }

    public start(): void {
        this.disposables.push(vscode.workspace.onDidSaveTextDocument(() => this.refresh()));
        this.disposables.push(vscode.workspace.onDidChangeWorkspaceFolders(() => this.refresh()));
        this.disposables.push(vscode.window.onDidChangeWindowState(state => {
            if (state.focused) {
                this.refresh();
            }
        }));
        this.disposables.push(vscode.workspace.onDidChangeConfiguration(event => {
            if (event.affectsConfiguration('TortoiseSVN.status')) {
                this.restartInterval();
                this.refresh();
            }
        }));

        let watcher = vscode.workspace.createFileSystemWatcher('**/*');
        this.disposables.push(watcher);
        this.disposables.push(watcher.onDidCreate(uri => this.onFileEvent(uri)));
        this.disposables.push(watcher.onDidDelete(uri => this.onFileEvent(uri)));
        this.disposables.push(watcher.onDidChange(uri => this.onFileEvent(uri)));

        this.restartInterval();
        this.refresh();
    }

    public refresh(): void {
        if (this.debounceTimer) {
            clearTimeout(this.debounceTimer);
        }
        this.debounceTimer = setTimeout(() => {
            this.debounceTimer = undefined;
            void this.scanAll();
        }, SvnStatusService.debounceMsConst);
    }

    public getStatus(fsPath: string): SvnStatusKind | undefined {
        let key = pathKey(fsPath);
        let exact = this.kindByPath.get(key);
        if (exact) {
            return exact;
        }
        return this.inheritedKind(key);
    }

    public getEntries(folderFsPath: string): SvnEntry[] {
        return this.entriesByFolder.get(pathKey(folderFsPath)) || [];
    }

    public isScanned(fsPath: string): boolean {
        let folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(fsPath));
        return !!folder && this.entriesByFolder.has(pathKey(folder.uri.fsPath));
    }

    public dispose(): void {
        if (this.debounceTimer) {
            clearTimeout(this.debounceTimer);
        }
        if (this.intervalTimer) {
            clearInterval(this.intervalTimer);
        }
        this.disposables.forEach(disposable => disposable.dispose());
        this.onDidChangeEmitter.dispose();
    }

    // svn reports an unversioned or ignored directory as a single entry and never lists what is
    // inside it, so everything below such a directory inherits its state.
    private inheritedKind(key: string): SvnStatusKind | undefined {
        if (this.containerKinds.size === 0) {
            return undefined;
        }
        let current = path.dirname(key);
        while (current && current !== path.dirname(current)) {
            let kind = this.containerKinds.get(current);
            if (kind) {
                return kind;
            }
            current = path.dirname(current);
        }
        return undefined;
    }

    private onFileEvent(uri: vscode.Uri): void {
        if (uri.scheme !== 'file') {
            return;
        }
        let key = pathKey(uri.fsPath);
        if (key.split(path.sep).indexOf('.svn') >= 0) {
            return;
        }
        if (this.inheritedKind(key) === 'ignored' || this.kindByPath.get(key) === 'ignored') {
            return;
        }
        this.refresh();
    }

    private restartInterval(): void {
        if (this.intervalTimer) {
            clearInterval(this.intervalTimer);
            this.intervalTimer = undefined;
        }
        let seconds = vscode.workspace.getConfiguration('TortoiseSVN').get<number>('status.refreshIntervalSeconds');
        if (seconds === undefined || seconds === null) {
            seconds = SvnStatusService.defaultIntervalSecondsConst;
        }
        if (seconds <= 0) {
            return;
        }
        this.intervalTimer = setInterval(() => this.refresh(), seconds * 1000);
    }

    private async scanAll(): Promise<void> {
        if (this.scanning) {
            this.rescanQueued = true;
            return;
        }
        this.scanning = true;
        try {
            await this.scanFolders();
        } finally {
            this.scanning = false;
        }
        if (this.rescanQueued) {
            this.rescanQueued = false;
            void this.scanAll();
        }
    }

    private async scanFolders(): Promise<void> {
        let configuration = vscode.workspace.getConfiguration('TortoiseSVN');
        if (configuration.get<boolean>('status.enabled') === false) {
            this.applyResults(new Map<string, SvnEntry[]>());
            return;
        }

        let showIgnored = configuration.get<boolean>('status.showIgnored') !== false;
        let args = showIgnored ? ['status', '--xml', '--no-ignore'] : ['status', '--xml'];
        let folders = vscode.workspace.workspaceFolders || [];
        let results = new Map<string, SvnEntry[]>();

        for (let folder of folders) {
            if (folder.uri.scheme !== 'file') {
                continue;
            }
            let folderPath = folder.uri.fsPath;
            let folderKey = pathKey(folderPath);
            try {
                let xml = await this.cli.run(args, folderPath);
                results.set(folderKey, this.parseEntries(xml, folderPath));
                this.failedFolders.delete(folderKey);
            } catch (error) {
                if (!this.failedFolders.has(folderKey)) {
                    this.failedFolders.add(folderKey);
                    this.log(`SVN status failed for ${folderPath}: ${error instanceof Error ? error.message : String(error)}`);
                }
                // Keep the last good result: a locked working copy or a failed single scan must not
                // clear every decoration until the next successful one.
                let previous = this.entriesByFolder.get(folderKey);
                if (previous) {
                    results.set(folderKey, previous);
                }
            }
        }

        this.applyResults(results);
    }

    // Firing on every scan, or firing without a URI list, makes VS Code drop and re-query every
    // decoration in the tree, which shows up as flicker. A scan that found nothing new must stay
    // silent, and a scan that did must name only what it touched.
    private applyResults(results: Map<string, SvnEntry[]>): void {
        let nextKindByPath = new Map<string, SvnStatusKind>();
        let nextPathByKey = new Map<string, string>();
        let nextContainerKinds = new Map<string, SvnStatusKind>();

        results.forEach(entries => {
            for (let entry of entries) {
                let key = pathKey(entry.fsPath);
                nextKindByPath.set(key, entry.kind);
                nextPathByKey.set(key, entry.fsPath);
                if (entry.kind === 'unversioned' || entry.kind === 'ignored') {
                    nextContainerKinds.set(key, entry.kind);
                }
            }
        });

        let changedPaths = this.collectChangedPaths(nextKindByPath, nextPathByKey);
        let foldersChanged = results.size !== this.entriesByFolder.size;

        this.entriesByFolder.clear();
        results.forEach((entries, folderKey) => this.entriesByFolder.set(folderKey, entries));
        SvnStatusService.replaceMap(this.kindByPath, nextKindByPath);
        SvnStatusService.replaceMap(this.pathByKey, nextPathByKey);
        SvnStatusService.replaceMap(this.containerKinds, nextContainerKinds);

        if (changedPaths.length === 0 && !foldersChanged) {
            return;
        }
        this.onDidChangeEmitter.fire(this.withAncestors(changedPaths).map(fsPath => vscode.Uri.file(fsPath)));
    }

    private collectChangedPaths(nextKindByPath: Map<string, SvnStatusKind>, nextPathByKey: Map<string, string>): string[] {
        let changed: string[] = [];
        nextKindByPath.forEach((kind, key) => {
            if (this.kindByPath.get(key) !== kind) {
                changed.push(nextPathByKey.get(key));
            }
        });
        this.kindByPath.forEach((kind, key) => {
            if (!nextKindByPath.has(key)) {
                changed.push(this.pathByKey.get(key));
            }
        });
        return changed;
    }

    // A propagated decoration also repaints the folders above the file, so they have to be part of
    // the same event.
    private withAncestors(changedPaths: string[]): string[] {
        let all = new Map<string, string>();
        for (let changedPath of changedPaths) {
            let current = changedPath;
            all.set(pathKey(current), current);
            let folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(current));
            if (!folder) {
                continue;
            }
            let stopKey = pathKey(folder.uri.fsPath);
            current = path.dirname(current);
            while (pathKey(current) !== stopKey && current !== path.dirname(current)) {
                all.set(pathKey(current), current);
                current = path.dirname(current);
            }
        }
        return Array.from(all.values());
    }

    private static replaceMap<T>(target: Map<string, T>, source: Map<string, T>): void {
        target.clear();
        source.forEach((value, key) => target.set(key, value));
    }

    private parseEntries(xml: string, folderPath: string): SvnEntry[] {
        let document = this.parser.parse(xml);
        let targets = SvnStatusService.toArray(document?.status?.target);
        let entries: SvnEntry[] = [];

        for (let target of targets) {
            for (let entry of SvnStatusService.toArray(target?.entry)) {
                let relativePath = entry?.['@path'];
                if (typeof relativePath !== 'string') {
                    continue;
                }
                let wcStatus = entry['wc-status'];
                let kind = this.mapKind(wcStatus?.['@item'], wcStatus?.['@props']);
                if (!kind) {
                    continue;
                }
                let fsPath = path.resolve(folderPath, relativePath);
                if (pathKey(fsPath) === pathKey(folderPath)) {
                    continue;
                }
                entries.push({ fsPath: fsPath, kind: kind });
            }
        }
        return entries;
    }

    // `item` is text produced by the svn binary, not a closed internal union: an unrecognised value
    // must leave the file undecorated rather than break the scan.
    private mapKind(item: string, props: string): SvnStatusKind | undefined {
        switch (item) {
            case 'modified':
                return 'modified';
            case 'added':
                return 'added';
            case 'deleted':
                return 'deleted';
            case 'missing':
                return 'missing';
            case 'replaced':
                return 'replaced';
            case 'conflicted':
                return 'conflicted';
            case 'unversioned':
                return 'unversioned';
            case 'ignored':
                return 'ignored';
            case 'normal':
            case 'external':
            case 'none':
            case undefined:
                return props === 'modified' || props === 'conflicted' ? 'modified' : undefined;
            default:
                if (!this.unknownItems.has(item)) {
                    this.unknownItems.add(item);
                    this.log(`Unhandled svn status item "${item}" — left undecorated.`);
                }
                return undefined;
        }
    }

    private static toArray(value: any): any[] {
        if (value === undefined || value === null) {
            return [];
        }
        return Array.isArray(value) ? value : [value];
    }
}
