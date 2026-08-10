'use strict';
import * as vscode from 'vscode';
import { SvnStatusService } from '../svn/svnStatusService';
import { SvnStatusKind } from '../svn/svnStatus.types';

interface DecorationSpec {
    badge: string;
    tooltip: string;
    color: string;
    propagate: boolean;
}

export class SvnDecorationProvider implements vscode.FileDecorationProvider, vscode.Disposable {
    // The git decoration colors are reused on purpose: the Explorer keeps the exact look the
    // built-in Git integration had, in every theme, now driven by SVN.
    private static readonly specByKindConst: Record<SvnStatusKind, DecorationSpec> = {
        modified: { badge: 'M', tooltip: 'Modified', color: 'gitDecoration.modifiedResourceForeground', propagate: true },
        added: { badge: 'A', tooltip: 'Added', color: 'gitDecoration.addedResourceForeground', propagate: true },
        deleted: { badge: 'D', tooltip: 'Deleted', color: 'gitDecoration.deletedResourceForeground', propagate: true },
        missing: { badge: '!', tooltip: 'Missing', color: 'gitDecoration.deletedResourceForeground', propagate: true },
        replaced: { badge: 'R', tooltip: 'Replaced', color: 'gitDecoration.modifiedResourceForeground', propagate: true },
        conflicted: { badge: 'C', tooltip: 'Conflicted', color: 'gitDecoration.conflictingResourceForeground', propagate: true },
        unversioned: { badge: '?', tooltip: 'Unversioned', color: 'gitDecoration.untrackedResourceForeground', propagate: true },
        ignored: { badge: 'I', tooltip: 'Ignored', color: 'gitDecoration.ignoredResourceForeground', propagate: false }
    };

    private readonly status: SvnStatusService;
    private readonly onDidChangeEmitter = new vscode.EventEmitter<undefined>();
    public readonly onDidChangeFileDecorations = this.onDidChangeEmitter.event;
    private readonly subscription: vscode.Disposable;

    constructor(status: SvnStatusService) {
        this.status = status;
        this.subscription = status.onDidChange(() => this.onDidChangeEmitter.fire(undefined));
    }

    public provideFileDecoration(uri: vscode.Uri): vscode.FileDecoration | undefined {
        if (uri.scheme !== 'file') {
            return undefined;
        }
        let kind = this.status.getStatus(uri.fsPath);
        if (!kind) {
            return undefined;
        }
        let spec = SvnDecorationProvider.specByKindConst[kind];
        let decoration = new vscode.FileDecoration(spec.badge, spec.tooltip, new vscode.ThemeColor(spec.color));
        decoration.propagate = spec.propagate;
        return decoration;
    }

    public dispose(): void {
        this.subscription.dispose();
        this.onDidChangeEmitter.dispose();
    }
}
