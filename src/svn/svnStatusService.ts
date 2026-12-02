import * as vscode from "vscode";
import * as fs from "fs";
import * as path from "path";
import { XMLParser } from "fast-xml-parser";
import { SvnCli } from "./svnCli";
import { SvnEntry, SvnStatusKind } from "./svnStatus.types";
import { isInside, pathKey } from "../util/pathKey";

interface XmlWcStatus {
    "@item"?: string;
    "@props"?: string;
}

interface XmlEntry {
    "@path"?: string;
    "wc-status"?: XmlWcStatus;
}

interface XmlTarget {
    entry?: XmlEntry | XmlEntry[];
}

interface XmlStatusDocument {
    status?: {
        target?: XmlTarget | XmlTarget[];
    };
}

export class SvnStatusService implements vscode.Disposable
{
    private static readonly debounceMsConst = 300;
    private static readonly defaultIntervalSecondsConst = 30;
    private static readonly databaseFilesConst = ["wc.db", "wc.db-wal"];

    private readonly cli: SvnCli;
    private readonly log: (message: string) => void;
    private readonly parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@" });

    private readonly entriesByFolder = new Map<string, SvnEntry[]>();
    private readonly kindByPath = new Map<string, SvnStatusKind>();
    private readonly pathByKey = new Map<string, string>();
    private readonly containerKinds = new Map<string, SvnStatusKind>();
    private readonly failedFolders = new Set<string>();
    private readonly unknownItems = new Set<string>();

    private readonly rootByFolder = new Map<string, string>();
    private readonly externalsByFolder = new Map<string, string[]>();
    private readonly stampByFolder = new Map<string, string>();
    private readonly touchedFolders = new Set<string>();

    private readonly onDidChangeEmitter = new vscode.EventEmitter<vscode.Uri[]>();
    public readonly onDidChange = this.onDidChangeEmitter.event;

    private readonly disposables: vscode.Disposable[] = [];
    private debounceTimer: NodeJS.Timeout | undefined;
    private intervalTimer: NodeJS.Timeout | undefined;
    private scanning = false;
    private rescanQueued = false;
    private forceQueued = false;

    constructor(cli: SvnCli, log: (message: string) => void)
    {
        this.cli = cli;
        this.log = log;
    }

    public start(): void
    {
        this.disposables.push(vscode.workspace.onDidSaveTextDocument(document => this.onFileEvent(document.uri)));
        this.disposables.push(vscode.workspace.onDidChangeWorkspaceFolders(() => this.scheduleScan()));
        this.disposables.push(vscode.window.onDidChangeWindowState(state =>
        {
            if (state.focused)
                this.scheduleScan();
        }));
        this.disposables.push(vscode.workspace.onDidChangeConfiguration(event =>
        {
            if (event.affectsConfiguration("TortoiseSVN.status"))
            {
                this.restartInterval();
                this.refresh();
            }
        }));

        const watcher = vscode.workspace.createFileSystemWatcher("**/*");
        this.disposables.push(watcher);
        this.disposables.push(watcher.onDidCreate(uri => this.onFileEvent(uri)));
        this.disposables.push(watcher.onDidDelete(uri => this.onFileEvent(uri)));
        this.disposables.push(watcher.onDidChange(uri => this.onFileEvent(uri)));

        this.restartInterval();
        this.refresh();
    }

    // Scans every folder, also the ones whose working copy and files did not change: it is called
    // for what the stamp cannot see, such as a changed setting or TortoiseSVN's global ignore list.
    public refresh(): void
    {
        this.forceQueued = true;
        this.scheduleScan();
    }

    private scheduleScan(): void
    {
        if (this.debounceTimer)
            clearTimeout(this.debounceTimer);
        this.debounceTimer = setTimeout(() =>
        {
            this.debounceTimer = undefined;
            void this.scanAll();
        }, SvnStatusService.debounceMsConst);
    }

    public getStatus(fsPath: string): SvnStatusKind | undefined
    {
        const key = pathKey(fsPath);
        const exact = this.kindByPath.get(key);
        if (exact)
            return exact;
        return this.inheritedKind(key);
    }

    public getEntries(folderFsPath: string): SvnEntry[]
    {
        return this.entriesByFolder.get(pathKey(folderFsPath)) || [];
    }

    public isScanned(fsPath: string): boolean
    {
        const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(fsPath));
        return !!folder && this.entriesByFolder.has(pathKey(folder.uri.fsPath));
    }

    public dispose(): void
    {
        if (this.debounceTimer)
            clearTimeout(this.debounceTimer);
        if (this.intervalTimer)
            clearInterval(this.intervalTimer);
        this.disposables.forEach(disposable => { disposable.dispose(); });
        this.onDidChangeEmitter.dispose();
    }

    // svn reports an unversioned or ignored directory as a single entry and never lists what is
    // inside it, so everything below such a directory inherits its state.
    private inheritedKind(key: string): SvnStatusKind | undefined
    {
        if (this.containerKinds.size === 0)
            return undefined;
        let current = path.dirname(key);
        while (current && current !== path.dirname(current))
        {
            const kind = this.containerKinds.get(current);
            if (kind)
                return kind;
            current = path.dirname(current);
        }
        return undefined;
    }

    private onFileEvent(uri: vscode.Uri): void
    {
        if (uri.scheme !== "file")
            return;
        const key = pathKey(uri.fsPath);
        if (key.split(path.sep).indexOf(".svn") >= 0)
            return;
        if (this.inheritedKind(key) === "ignored" || this.kindByPath.get(key) === "ignored")
            return;
        // Workspace folders can nest, and the outer folder's scan lists the inner folder's files too.
        for (const folder of vscode.workspace.workspaceFolders || [])
        {
            if (folder.uri.scheme === "file" && isInside(folder.uri.fsPath, uri.fsPath))
                this.touchedFolders.add(pathKey(folder.uri.fsPath));
        }
        this.scheduleScan();
    }

    private restartInterval(): void
    {
        if (this.intervalTimer)
        {
            clearInterval(this.intervalTimer);
            this.intervalTimer = undefined;
        }
        let seconds = vscode.workspace.getConfiguration("TortoiseSVN").get<number>("status.refreshIntervalSeconds");
        if (seconds === undefined || seconds === null)
            seconds = SvnStatusService.defaultIntervalSecondsConst;
        if (seconds <= 0)
            return;
        this.intervalTimer = setInterval(() => this.scheduleScan(), seconds * 1000);
    }

    private async scanAll(): Promise<void>
    {
        if (this.scanning)
        {
            this.rescanQueued = true;
            return;
        }
        this.scanning = true;
        const force = this.forceQueued;
        this.forceQueued = false;
        try
        {
            await this.scanFolders(force);
        }
        finally
        {
            this.scanning = false;
        }
        if (this.rescanQueued)
        {
            this.rescanQueued = false;
            void this.scanAll();
        }
    }

    // A folder is scanned only when a file below it changed or the stamp of its working copy did, so
    // an idle tick costs a few stat calls and starts no svn process.
    private async scanFolders(force: boolean): Promise<void>
    {
        const configuration = vscode.workspace.getConfiguration("TortoiseSVN");
        if (configuration.get<boolean>("status.enabled") === false)
        {
            this.applyResults(new Map<string, SvnEntry[]>());
            return;
        }

        const showIgnored = configuration.get<boolean>("status.showIgnored") !== false;
        const args = showIgnored ? ["status", "--xml", "--no-ignore"] : ["status", "--xml"];
        const folders = (vscode.workspace.workspaceFolders || []).filter(folder => folder.uri.scheme === "file");
        const results = new Map<string, SvnEntry[]>();
        const stampByDirectory = new Map<string, Promise<string | undefined>>();
        const stampOf = (directory: string) =>
        {
            const key = pathKey(directory);
            let stamp = stampByDirectory.get(key);
            if (!stamp)
            {
                stamp = SvnStatusService.databaseStamp(directory);
                stampByDirectory.set(key, stamp);
            }
            return stamp;
        };

        this.forgetRemovedFolders(new Set(folders.map(folder => pathKey(folder.uri.fsPath))));

        for (const folder of folders)
        {
            const folderPath = folder.uri.fsPath;
            const folderKey = pathKey(folderPath);
            const root = await this.workingCopyRoot(folderKey, folderPath);
            const rootStamp = root ? await stampOf(root) : undefined;
            if (!rootStamp)
            {
                this.rootByFolder.delete(folderKey);
                this.stampByFolder.delete(folderKey);
                this.touchedFolders.delete(folderKey);
                continue;
            }
            const externalStamps = await Promise.all((this.externalsByFolder.get(folderKey) || []).map(stampOf));
            const stamp = [rootStamp].concat(externalStamps.map(externalStamp => externalStamp || "-")).join("|");

            const previous = this.entriesByFolder.get(folderKey);
            if (!force && !this.touchedFolders.has(folderKey) && stamp === this.stampByFolder.get(folderKey))
            {
                if (previous)
                    results.set(folderKey, previous);
                continue;
            }
            // Recorded before the scan: a change that lands while svn runs leaves a newer stamp, and a
            // failed scan waits for the next change instead of failing again on every tick.
            this.touchedFolders.delete(folderKey);
            this.stampByFolder.set(folderKey, stamp);

            try
            {
                const xml = await this.cli.run(args, folderPath);
                const externals: string[] = [];
                results.set(folderKey, this.parseEntries(xml, folderPath, externals));
                this.externalsByFolder.set(folderKey, externals);
                this.failedFolders.delete(folderKey);
            }
            catch (error)
            {
                if (!this.failedFolders.has(folderKey))
                {
                    this.failedFolders.add(folderKey);
                    this.log(`SVN status failed for ${folderPath}: ${error instanceof Error ? error.message : String(error)}`);
                }
                // Keep the last good result: a locked working copy or a failed single scan must not
                // clear every decoration until the next successful one.
                if (previous)
                    results.set(folderKey, previous);
            }
        }

        this.applyResults(results);
    }

    private async workingCopyRoot(folderKey: string, folderPath: string): Promise<string | undefined>
    {
        const cached = this.rootByFolder.get(folderKey);
        if (cached)
            return cached;
        for (let current = folderPath; ; current = path.dirname(current))
        {
            if (await SvnStatusService.databaseStamp(current))
            {
                this.rootByFolder.set(folderKey, current);
                return current;
            }
            if (path.dirname(current) === current)
                return undefined;
        }
    }

    // svn writes .svn/wc.db for everything that changes the working copy (commit, update, revert,
    // resolve, add, lock) and never for a read such as status, so its stamp changes only with the
    // working copy. Returns undefined when the directory is not a working copy root.
    private static async databaseStamp(directory: string): Promise<string | undefined>
    {
        const stats = await Promise.all(SvnStatusService.databaseFilesConst.map(name =>
            fs.promises.stat(path.join(directory, ".svn", name)).catch((error: NodeJS.ErrnoException) => error.code === "ENOENT" ? undefined : error)));
        if (!stats[0])
            return undefined;
        return stats.map(stat => stat instanceof fs.Stats ? `${stat.mtimeMs}:${stat.size}` : stat ? "?" : "-").join(",");
    }

    // A folder removed and added again must not compare against the stamp of its old scan, whose
    // entries are gone.
    private forgetRemovedFolders(folderKeys: Set<string>): void
    {
        const collections: { keys(): IterableIterator<string>; delete(key: string): boolean }[] =
            [this.rootByFolder, this.externalsByFolder, this.stampByFolder, this.touchedFolders];
        for (const collection of collections)
        {
            for (const key of Array.from(collection.keys()))
            {
                if (!folderKeys.has(key))
                    collection.delete(key);
            }
        }
    }

    // Firing on every scan, or firing without a URI list, makes VS Code drop and re-query every
    // decoration in the tree, which shows up as flicker. A scan that found nothing new must stay
    // silent, and a scan that did must name only what it touched.
    private applyResults(results: Map<string, SvnEntry[]>): void
    {
        const nextKindByPath = new Map<string, SvnStatusKind>();
        const nextPathByKey = new Map<string, string>();
        const nextContainerKinds = new Map<string, SvnStatusKind>();

        results.forEach(entries =>
        {
            for (const entry of entries)
            {
                const key = pathKey(entry.fsPath);
                nextKindByPath.set(key, entry.kind);
                nextPathByKey.set(key, entry.fsPath);
                if (entry.kind === "unversioned" || entry.kind === "ignored")
                    nextContainerKinds.set(key, entry.kind);
            }
        });

        const changedPaths = this.collectChangedPaths(nextKindByPath, nextPathByKey);
        const foldersChanged = results.size !== this.entriesByFolder.size;

        this.entriesByFolder.clear();
        results.forEach((entries, folderKey) => this.entriesByFolder.set(folderKey, entries));
        SvnStatusService.replaceMap(this.kindByPath, nextKindByPath);
        SvnStatusService.replaceMap(this.pathByKey, nextPathByKey);
        SvnStatusService.replaceMap(this.containerKinds, nextContainerKinds);

        if (changedPaths.length === 0 && !foldersChanged)
            return;
        this.onDidChangeEmitter.fire(this.withAncestors(changedPaths).map(fsPath => vscode.Uri.file(fsPath)));
    }

    private collectChangedPaths(nextKindByPath: Map<string, SvnStatusKind>, nextPathByKey: Map<string, string>): string[]
    {
        const changed: string[] = [];
        nextKindByPath.forEach((kind, key) =>
        {
            if (this.kindByPath.get(key) !== kind)
            {
                const nextPath = nextPathByKey.get(key);
                if (nextPath !== undefined)
                    changed.push(nextPath);
            }
        });
        this.kindByPath.forEach((_kind, key) =>
        {
            if (!nextKindByPath.has(key))
            {
                const oldPath = this.pathByKey.get(key);
                if (oldPath !== undefined)
                    changed.push(oldPath);
            }
        });
        return changed;
    }

    // A propagated decoration also repaints the folders above the file, so they have to be part of
    // the same event.
    private withAncestors(changedPaths: string[]): string[]
    {
        const all = new Map<string, string>();
        for (const changedPath of changedPaths)
        {
            let current = changedPath;
            all.set(pathKey(current), current);
            const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(current));
            if (!folder)
                continue;
            const stopKey = pathKey(folder.uri.fsPath);
            current = path.dirname(current);
            while (pathKey(current) !== stopKey && current !== path.dirname(current))
            {
                all.set(pathKey(current), current);
                current = path.dirname(current);
            }
        }
        return Array.from(all.values());
    }

    private static replaceMap<T>(target: Map<string, T>, source: Map<string, T>): void
    {
        target.clear();
        source.forEach((value, key) => target.set(key, value));
    }

    // A plain svn status also lists the content of externals, and each directory external is a
    // working copy with its own wc.db, so their paths go to `externals` for the stamp.
    public parseEntries(xml: string, folderPath: string, externals: string[]): SvnEntry[]
    {
        const document = this.parser.parse(xml) as XmlStatusDocument | undefined;
        const targets = SvnStatusService.toArray(document?.status?.target);
        const entries: SvnEntry[] = [];

        for (const target of targets)
        {
            for (const entry of SvnStatusService.toArray(target?.entry))
            {
                const relativePath = entry?.["@path"];
                if (typeof relativePath !== "string")
                    continue;
                const wcStatus = entry["wc-status"];
                const fsPath = path.resolve(folderPath, relativePath);
                if (wcStatus?.["@item"] === "external")
                    externals.push(fsPath);
                const kind = this.mapKind(wcStatus?.["@item"], wcStatus?.["@props"]);
                if (!kind)
                    continue;
                if (pathKey(fsPath) === pathKey(folderPath))
                    continue;
                entries.push({ fsPath: fsPath, kind: kind });
            }
        }
        return entries;
    }

    // `item` is text produced by the svn binary, not a closed internal union: an unrecognised value
    // must leave the file undecorated rather than break the scan.
    private mapKind(item: string | undefined, props: string | undefined): SvnStatusKind | undefined
    {
        switch (item)
        {
            case "modified":
                return "modified";
            case "added":
                return "added";
            case "deleted":
                return "deleted";
            case "missing":
                return "missing";
            case "replaced":
                return "replaced";
            case "conflicted":
                return "conflicted";
            case "unversioned":
                return "unversioned";
            case "ignored":
                return "ignored";
            case "normal":
            case "external":
            case "none":
            case undefined:
                return props === "modified" || props === "conflicted" ? "modified" : undefined;
            default:
                if (!this.unknownItems.has(item))
                {
                    this.unknownItems.add(item);
                    this.log(`Unhandled svn status item "${item}" — left undecorated.`);
                }
                return undefined;
        }
    }

    private static toArray<T>(value: T | T[] | undefined | null): T[]
    {
        if (value === undefined || value === null)
            return [];
        return Array.isArray(value) ? value : [value];
    }
}
