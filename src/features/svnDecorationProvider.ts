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
    // Own color ids, defaulting to the git palette: the `gitDecoration.*` colors are contributed by
    // the built-in Git extension and stop existing once it is disabled, which leaves the badges
    // rendered in the plain foreground color.
    private static readonly specByKindConst: Record<SvnStatusKind, DecorationSpec> = {
        modified: { badge: 'M', tooltip: 'Modified', color: 'tortoiseSvn.modifiedResourceForeground', propagate: true },
        added: { badge: 'A', tooltip: 'Added', color: 'tortoiseSvn.addedResourceForeground', propagate: true },
        deleted: { badge: 'D', tooltip: 'Deleted', color: 'tortoiseSvn.deletedResourceForeground', propagate: true },
        missing: { badge: '!', tooltip: 'Missing', color: 'tortoiseSvn.deletedResourceForeground', propagate: true },
        replaced: { badge: 'R', tooltip: 'Replaced', color: 'tortoiseSvn.modifiedResourceForeground', propagate: true },
        conflicted: { badge: 'C', tooltip: 'Conflicted', color: 'tortoiseSvn.conflictingResourceForeground', propagate: true },
        unversioned: { badge: '?', tooltip: 'Unversioned', color: 'tortoiseSvn.unversionedResourceForeground', propagate: true },
        ignored: { badge: 'I', tooltip: 'Ignored', color: 'tortoiseSvn.ignoredResourceForeground', propagate: false }
    };

    private readonly status: SvnStatusService;
    private readonly onDidChangeEmitter = new vscode.EventEmitter<vscode.Uri[]>();
    public readonly onDidChangeFileDecorations = this.onDidChangeEmitter.event;
    private readonly subscription: vscode.Disposable;

    constructor(status: SvnStatusService) {
        this.status = status;
        this.subscription = status.onDidChange(changed => this.onDidChangeEmitter.fire(changed));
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
