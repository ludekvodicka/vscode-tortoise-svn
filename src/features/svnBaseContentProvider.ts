'use strict';
import * as vscode from 'vscode';
import * as path from 'path';
import { SvnCli } from '../svn/svnCli';
import { SvnStatusService } from '../svn/svnStatusService';
import { SvnStatusKind } from '../svn/svnStatus.types';
import { pathKey } from '../util/pathKey';

// Serves the BASE revision of a working copy file, which is what the quick diff gutter and the
// Source Control diff editor compare the working file against.
export class SvnBaseContentProvider implements vscode.TextDocumentContentProvider, vscode.Disposable {
    // `svn` is taken by johnstoncode.svn-scm; sharing a scheme with it would cross the two caches.
    public static readonly schemeConst = 'tsvn-base';

    private readonly cli: SvnCli;
    private readonly status: SvnStatusService;
    private readonly log: (message: string) => void;

    private readonly contentCache = new Map<string, { fsPath: string; content: string }>();
    private readonly unavailable = new Set<string>();
    private readonly onDidChangeEmitter = new vscode.EventEmitter<vscode.Uri>();
    public readonly onDidChange = this.onDidChangeEmitter.event;
    private readonly subscription: vscode.Disposable;

    constructor(cli: SvnCli, status: SvnStatusService, log: (message: string) => void) {
        this.cli = cli;
        this.status = status;
        this.log = log;
        this.subscription = status.onDidChange(changed => this.invalidate(changed));
    }

    public toBaseUri(fsPath: string): vscode.Uri {
        return vscode.Uri.file(fsPath).with({ scheme: SvnBaseContentProvider.schemeConst });
    }

    public provideOriginalResource(uri: vscode.Uri): vscode.Uri | undefined {
        if (uri.scheme !== 'file' || !this.status.isScanned(uri.fsPath)) {
            return undefined;
        }
        if (this.unavailable.has(pathKey(uri.fsPath))) {
            return undefined;
        }
        if (this.status.getStatus(uri.fsPath) === 'ignored') {
            return undefined;
        }
        return this.toBaseUri(uri.fsPath);
    }

    public async provideTextDocumentContent(uri: vscode.Uri): Promise<string> {
        let fsPath = uri.with({ scheme: 'file' }).fsPath;
        let key = pathKey(fsPath);
        // A file that has no BASE yet is diffed against empty content, so its whole length is marked
        // in the gutter instead of a new file having no marks at all. VS Code paints those marks as
        // changed, not added: it classifies a change as added only when no original line is
        // involved, and an empty document still has one line, so the first line always collides.
        // Kept deliberately, the alternative being no marks.
        if (SvnBaseContentProvider.hasNoBase(this.status.getStatus(fsPath))) {
            return '';
        }
        let cached = this.contentCache.get(key);
        if (cached !== undefined) {
            return cached.content;
        }
        try {
            let content = await this.cli.run(['cat', '-r', 'BASE', fsPath], path.dirname(fsPath));
            this.contentCache.set(key, { fsPath: fsPath, content: content });
            this.unavailable.delete(key);
            return content;
        } catch (error) {
            // Remembered so the quick diff stops asking for a file svn cannot serve.
            this.unavailable.add(key);
            this.log(`svn cat failed for ${fsPath}: ${error instanceof Error ? error.message : String(error)}`);
            return '';
        }
    }

    public dispose(): void {
        this.subscription.dispose();
        this.onDidChangeEmitter.dispose();
    }

    private static hasNoBase(kind: SvnStatusKind | undefined): boolean {
        return kind === 'added' || kind === 'unversioned';
    }

    // The change event is fired only for the files the scan actually touched: telling VS Code that
    // every cached BASE changed would reload each open diff editor on an unrelated change. The rest
    // of the cache is still dropped, because an update can replace a BASE without changing the
    // status of the file, and is then re-read on the next request.
    private invalidate(changed: vscode.Uri[]): void {
        let changedUris: vscode.Uri[] = [];
        for (let uri of changed) {
            let cached = this.contentCache.get(pathKey(uri.fsPath));
            if (cached) {
                changedUris.push(this.toBaseUri(cached.fsPath));
            }
        }
        this.contentCache.clear();
        this.unavailable.clear();
        changedUris.forEach(uri => this.onDidChangeEmitter.fire(uri));
    }
}
