import * as vscode from "vscode";
import { SvnStatusService } from "../svn/svnStatusService";
import { SvnEntry, SvnStatusKind } from "../svn/svnStatus.types";
import { SvnBaseContentProvider } from "./svnBaseContentProvider";
import { pathKey } from "../util/pathKey";

interface FolderControl {
    sourceControl: vscode.SourceControl;
    changes: vscode.SourceControlResourceGroup;
    conflicts: vscode.SourceControlResourceGroup;
    unversioned: vscode.SourceControlResourceGroup;
}

export class SvnSourceControlManager implements vscode.Disposable
{
    public static readonly providerIdConst = "tortoise-svn";

    private static readonly tooltipByKindConst: Record<SvnStatusKind, string> = {
        modified: "Modified",
        added: "Added",
        deleted: "Deleted",
        missing: "Missing",
        replaced: "Replaced",
        conflicted: "Conflicted",
        unversioned: "Unversioned",
        ignored: "Ignored"
    };

    private readonly status: SvnStatusService;
    private readonly baseProvider: SvnBaseContentProvider;
    private readonly controls = new Map<string, FolderControl>();
    private readonly disposables: vscode.Disposable[] = [];
    private enabled = true;
    private quickDiffEnabled = true;

    constructor(status: SvnStatusService, baseProvider: SvnBaseContentProvider)
    {
        this.status = status;
        this.baseProvider = baseProvider;
    }

    public start(): void
    {
        this.disposables.push(this.status.onDidChange(() => this.sync()));
        this.disposables.push(vscode.workspace.onDidChangeWorkspaceFolders(() => this.sync()));
        this.sync();
    }

    public setEnabled(enabled: boolean): void
    {
        if (this.enabled === enabled)
            return;
        this.enabled = enabled;
        if (!enabled)
        {
            this.disposeControls();
            return;
        }
        this.sync();
    }

    public setQuickDiffEnabled(enabled: boolean): void
    {
        if (this.quickDiffEnabled === enabled)
            return;
        this.quickDiffEnabled = enabled;
        this.controls.forEach(control => control.sourceControl.quickDiffProvider = this.buildQuickDiffProvider());
    }

    public dispose(): void
    {
        this.disposables.forEach(disposable => { disposable.dispose(); });
        this.disposeControls();
    }

    private disposeControls(): void
    {
        this.controls.forEach(control => control.sourceControl.dispose());
        this.controls.clear();
    }

    private sync(): void
    {
        if (!this.enabled)
            return;
        const folders = (vscode.workspace.workspaceFolders || []).filter(folder => folder.uri.scheme === "file");
        const liveKeys = new Set<string>();

        for (const folder of folders)
        {
            const key = pathKey(folder.uri.fsPath);
            liveKeys.add(key);
            let control = this.controls.get(key);
            if (!control)
            {
                control = this.createControl(folder, folders.length > 1);
                this.controls.set(key, control);
            }
            this.fill(control, this.status.getEntries(folder.uri.fsPath));
        }

        for (const key of Array.from(this.controls.keys()))
        {
            if (!liveKeys.has(key))
            {
                this.controls.get(key)?.sourceControl.dispose();
                this.controls.delete(key);
            }
        }
    }

    private createControl(folder: vscode.WorkspaceFolder, multiRoot: boolean): FolderControl
    {
        const label = multiRoot ? `SVN (${folder.name})` : "SVN";
        const sourceControl = vscode.scm.createSourceControl(SvnSourceControlManager.providerIdConst, label, folder.uri);
        // Commits go through the TortoiseSVN dialog, so an input box promising a message here
        // would be a dead end.
        sourceControl.inputBox.visible = false;
        sourceControl.quickDiffProvider = this.buildQuickDiffProvider();

        const changes = sourceControl.createResourceGroup("changes", "Changes");
        const conflicts = sourceControl.createResourceGroup("conflicts", "Conflicts");
        const unversioned = sourceControl.createResourceGroup("unversioned", "Unversioned");
        conflicts.hideWhenEmpty = true;
        unversioned.hideWhenEmpty = true;

        return { sourceControl: sourceControl, changes: changes, conflicts: conflicts, unversioned: unversioned };
    }

    private buildQuickDiffProvider(): vscode.QuickDiffProvider | undefined
    {
        if (!this.quickDiffEnabled)
            return undefined;
        return { provideOriginalResource: uri => this.baseProvider.provideOriginalResource(uri) };
    }

    private fill(control: FolderControl, entries: SvnEntry[]): void
    {
        const changes: vscode.SourceControlResourceState[] = [];
        const conflicts: vscode.SourceControlResourceState[] = [];
        const unversioned: vscode.SourceControlResourceState[] = [];

        const sorted = entries.slice().sort((left, right) => left.fsPath.localeCompare(right.fsPath));
        for (const entry of sorted)
        {
            if (entry.kind === "ignored")
                continue;
            const state = this.toResourceState(entry);
            if (entry.kind === "conflicted")
                conflicts.push(state);
            else if (entry.kind === "unversioned")
                unversioned.push(state);
            else
                changes.push(state);
        }

        control.changes.resourceStates = changes;
        control.conflicts.resourceStates = conflicts;
        control.unversioned.resourceStates = unversioned;
        control.sourceControl.count = changes.length + conflicts.length + unversioned.length;
    }

    private toResourceState(entry: SvnEntry): vscode.SourceControlResourceState
    {
        const resourceUri = vscode.Uri.file(entry.fsPath);
        const tooltip = SvnSourceControlManager.tooltipByKindConst[entry.kind];
        return {
            resourceUri: resourceUri,
            command: this.toCommand(entry, resourceUri),
            contextValue: entry.kind,
            decorations: {
                tooltip: tooltip,
                strikeThrough: entry.kind === "deleted" || entry.kind === "missing"
            }
        };
    }

    private toCommand(entry: SvnEntry, resourceUri: vscode.Uri): vscode.Command
    {
        const name = resourceUri.path.split("/").pop() ?? "";
        if (entry.kind === "deleted" || entry.kind === "missing")
            return { command: "vscode.open", title: "Open BASE", arguments: [this.baseProvider.toBaseUri(entry.fsPath)] };
        if (entry.kind === "unversioned" || entry.kind === "added")
            return { command: "vscode.open", title: "Open", arguments: [resourceUri] };
        return {
            command: "vscode.diff",
            title: "Open Diff",
            arguments: [this.baseProvider.toBaseUri(entry.fsPath), resourceUri, `${name} (BASE ↔ Working Copy)`]
        };
    }
}
