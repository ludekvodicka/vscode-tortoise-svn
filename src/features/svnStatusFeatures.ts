import * as vscode from "vscode";
import { SvnDecorationProvider } from "./svnDecorationProvider";
import { SvnSourceControlManager } from "./svnSourceControlManager";

// Turns the three status settings into registrations. Explorer decorations are registered and
// unregistered rather than answered with `undefined`, so switching them off also removes the
// provider from the ones VS Code asks.
export class SvnStatusFeatures implements vscode.Disposable
{
    private readonly decorationProvider: SvnDecorationProvider;
    private readonly sourceControlManager: SvnSourceControlManager;
    private readonly disposables: vscode.Disposable[] = [];
    private decorationRegistration: vscode.Disposable | undefined;

    constructor(decorationProvider: SvnDecorationProvider, sourceControlManager: SvnSourceControlManager)
    {
        this.decorationProvider = decorationProvider;
        this.sourceControlManager = sourceControlManager;
    }

    public start(): void
    {
        this.apply();
        this.disposables.push(vscode.workspace.onDidChangeConfiguration(event =>
        {
            if (event.affectsConfiguration("TortoiseSVN.status"))
                this.apply();
        }));
    }

    public dispose(): void
    {
        this.disposables.forEach(disposable => { disposable.dispose(); });
        this.setDecorationsEnabled(false);
    }

    private apply(): void
    {
        const configuration = vscode.workspace.getConfiguration("TortoiseSVN");
        const master = configuration.get<boolean>("status.enabled") !== false;
        this.setDecorationsEnabled(master && configuration.get<boolean>("status.explorerDecorations") !== false);
        this.sourceControlManager.setEnabled(master && configuration.get<boolean>("status.sourceControl") !== false);
        this.sourceControlManager.setQuickDiffEnabled(master && configuration.get<boolean>("status.quickDiff") !== false);
    }

    private setDecorationsEnabled(enabled: boolean): void
    {
        if (enabled === !!this.decorationRegistration)
            return;
        if (!enabled)
        {
            this.decorationRegistration?.dispose();
            this.decorationRegistration = undefined;
            return;
        }
        this.decorationRegistration = vscode.window.registerFileDecorationProvider(this.decorationProvider);
    }
}
