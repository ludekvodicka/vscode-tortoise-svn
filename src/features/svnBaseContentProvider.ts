'use strict';
import * as vscode from 'vscode';
import * as path from 'path';
import { SvnCli } from '../svn/svnCli';
import { SvnStatusService } from '../svn/svnStatusService';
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
        this.subscription = status.onDidChange(() => this.invalidate());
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
        let kind = this.status.getStatus(uri.fsPath);
        if (kind === 'unversioned' || kind === 'ignored' || kind === 'added') {
            return undefined;
        }
        return this.toBaseUri(uri.fsPath);
    }

    public async provideTextDocumentContent(uri: vscode.Uri): Promise<string> {
        let fsPath = uri.with({ scheme: 'file' }).fsPath;
        let key = pathKey(fsPath);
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

    private invalidate(): void {
        let cachedPaths = Array.from(this.contentCache.values()).map(cached => cached.fsPath);
        this.contentCache.clear();
        this.unavailable.clear();
        for (let fsPath of cachedPaths) {
            this.onDidChangeEmitter.fire(this.toBaseUri(fsPath));
        }
    }
}
