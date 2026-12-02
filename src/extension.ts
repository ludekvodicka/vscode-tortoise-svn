import * as vscode from "vscode";
import * as path from "path";
import * as fs from "fs";
import { TortoiseCommand } from "./tortoise/tortoiseCommand";
import { SvnCli } from "./svn/svnCli";
import { SvnStatusService } from "./svn/svnStatusService";
import { SvnDecorationProvider } from "./features/svnDecorationProvider";
import { SvnBaseContentProvider } from "./features/svnBaseContentProvider";
import { SvnSourceControlManager } from "./features/svnSourceControlManager";
import { SvnStatusFeatures } from "./features/svnStatusFeatures";

const DIRECTORY_ACTIONS: string[] = [
    "update", "commit", "revert", "cleanup", "log", "add", "diff",
    "lock", "unlock", "merge", "repostatus", "repobrowser", "switch",
    "resolve", "createpatch", "revisiongraph", "properties", "shelve", "unshelve"
];

const FILE_ACTIONS: string[] = [
    "update", "commit", "revert", "cleanup", "log", "add", "blame", "diff",
    "lock", "unlock", "repostatus", "resolve", "conflicteditor",
    "createpatch", "rename", "remove", "properties"
];

interface SvnQuickPickItem extends vscode.QuickPickItem {
    action?: string;
    path: string;
}

// Find the workspace folder that contains the given path
function getWorkspaceRootForPath(fsPath?: string): string | undefined
{
    if (fsPath)
    {
        const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(fsPath));
        if (folder)
            return folder.uri.fsPath;
    }
    // Fallback: active editor's workspace folder, then first folder
    const activeUri = vscode.window.activeTextEditor?.document.uri;
    if (activeUri)
    {
        const folder = vscode.workspace.getWorkspaceFolder(activeUri);
        if (folder)
            return folder.uri.fsPath;
    }
    return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
}

// A command can be invoked from the Explorer (Uri), from the Source Control panel
// (SourceControlResourceState) or from a Source Control title bar (SourceControl).
function toFsPath(arg?: unknown): string | undefined
{
    if (!arg || typeof arg !== "object")
        return undefined;
    if (arg instanceof vscode.Uri)
        return arg.fsPath;
    if ("resourceUri" in arg && arg.resourceUri instanceof vscode.Uri)
        return arg.resourceUri.fsPath;
    if ("rootUri" in arg && arg.rootUri instanceof vscode.Uri)
        return arg.rootUri.fsPath;
    return undefined;
}

export function activate(context: vscode.ExtensionContext): void
{
    const outputChannel = vscode.window.createOutputChannel("TortoiseSVN");
    context.subscriptions.push(outputChannel);
    const log = (message: string) => outputChannel.appendLine(message);

    const svnCli = new SvnCli(log);
    const statusService = new SvnStatusService(svnCli, log);
    context.subscriptions.push(statusService);

    const tortoiseCommand = new TortoiseCommand(outputChannel, () => statusService.refresh());

    const decorationProvider = new SvnDecorationProvider(statusService);
    context.subscriptions.push(decorationProvider);

    const baseContentProvider = new SvnBaseContentProvider(svnCli, statusService, log);
    context.subscriptions.push(baseContentProvider);
    context.subscriptions.push(vscode.workspace.registerTextDocumentContentProvider(
        SvnBaseContentProvider.schemeConst, baseContentProvider));

    const sourceControlManager = new SvnSourceControlManager(statusService, baseContentProvider);
    context.subscriptions.push(sourceControlManager);
    sourceControlManager.start();

    const statusFeatures = new SvnStatusFeatures(decorationProvider, sourceControlManager);
    context.subscriptions.push(statusFeatures);
    statusFeatures.start();

    statusService.start();

    DIRECTORY_ACTIONS.forEach((action) =>
    {
        const disposable = vscode.commands.registerCommand(`workspace tortoise-svn ${action}`, (arg?: unknown) =>
        {
            tortoiseCommand.exec(action, toFsPath(arg) || getWorkspaceRootForPath() || "");
        });
        context.subscriptions.push(disposable);
    });

    FILE_ACTIONS.forEach((action) =>
    {
        const disposable = vscode.commands.registerCommand(`file tortoise-svn ${action}`, (arg?: unknown) =>
        {
            const filePath = toFsPath(arg) || vscode.window.activeTextEditor?.document.uri.fsPath;
            if (!filePath)
            {
                void vscode.window.showWarningMessage("This command requires an open file in the text editor.");
                return;
            }
            tortoiseCommand.exec(action, filePath);
        });
        context.subscriptions.push(disposable);
    });

    const disposableNeedChoose = vscode.commands.registerCommand("tortoise-svn ...", async (arg?: unknown) =>
    {
        const uriInfo = new UriInfo(toFsPath(arg));
        const actionQuickPickItems = uriInfo.getActionQuickPickItem();
        const quickPickItem = await vscode.window.showQuickPick<SvnQuickPickItem>(actionQuickPickItems);
        if (quickPickItem?.action)
            tortoiseCommand.exec(quickPickItem.action, quickPickItem.path);
    });
    context.subscriptions.push(disposableNeedChoose);

    const disposableDropdown = vscode.commands.registerCommand("tortoise-svn ...(select path)", async () =>
    {
        const rootPath = getWorkspaceRootForPath();
        if (!rootPath)
        {
            void vscode.window.showWarningMessage("No workspace folder open.");
            return;
        }
        const quickPickItems = await getQuickPickItemsFromDir(rootPath);
        const selectedPath = await vscode.window.showQuickPick<SvnQuickPickItem>(quickPickItems);
        if (!selectedPath)
            return;
        const uriInfo = new UriInfo(selectedPath.path);
        const actionQuickPickItems = uriInfo.getActionQuickPickItem();
        const action = await vscode.window.showQuickPick<SvnQuickPickItem>(actionQuickPickItems);
        if (action?.action)
            tortoiseCommand.exec(action.action, action.path);
    });
    context.subscriptions.push(disposableDropdown);

    // Context menu commands — short titles, URI-aware
    const CONTEXT_ACTIONS: { action: string; id: string }[] = [
        { action: "update", id: "tortoise-svn.ctx.update" },
        { action: "commit", id: "tortoise-svn.ctx.commit" },
        { action: "repostatus", id: "tortoise-svn.ctx.repostatus" },
        { action: "log", id: "tortoise-svn.ctx.log" },
        { action: "diff", id: "tortoise-svn.ctx.diff" },
        { action: "revert", id: "tortoise-svn.ctx.revert" },
        { action: "add", id: "tortoise-svn.ctx.add" },
        { action: "cleanup", id: "tortoise-svn.ctx.cleanup" },
        { action: "resolve", id: "tortoise-svn.ctx.resolve" },
        { action: "blame", id: "tortoise-svn.ctx.blame" }
    ];
    CONTEXT_ACTIONS.forEach(({ action, id }) =>
    {
        const disposable = vscode.commands.registerCommand(id, (arg?: unknown) =>
        {
            const target = toFsPath(arg);
            tortoiseCommand.exec(action, target || getWorkspaceRootForPath(target) || "");
        });
        context.subscriptions.push(disposable);
    });

    // Workspace-level action picker — detects correct workspace folder from context
    const disposableWorkspaceCtx = vscode.commands.registerCommand("tortoise-svn.ctx.workspace", async (arg?: unknown) =>
    {
        const rootPath = getWorkspaceRootForPath(toFsPath(arg));
        if (!rootPath)
        {
            void vscode.window.showWarningMessage("No workspace folder open.");
            return;
        }
        const uriInfo = new UriInfo(rootPath);
        const actionQuickPickItems = uriInfo.getActionQuickPickItem();
        const quickPickItem = await vscode.window.showQuickPick<SvnQuickPickItem>(actionQuickPickItems);
        if (quickPickItem?.action)
            tortoiseCommand.exec(quickPickItem.action, quickPickItem.path);
    });
    context.subscriptions.push(disposableWorkspaceCtx);

    // TortoiseSVN settings dialog
    const disposableSettings = vscode.commands.registerCommand("tortoise-svn.settings", () =>
    {
        tortoiseCommand.exec("settings", "");
    });
    context.subscriptions.push(disposableSettings);

    context.subscriptions.push(vscode.commands.registerCommand("tortoise-svn.status.refresh", () =>
    {
        statusService.refresh();
    }));

    // Status bar item — click to open Check for Modifications
    const statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 0);
    statusBarItem.text = "$(source-control) SVN";
    statusBarItem.tooltip = "SVN: Check for Modifications";
    statusBarItem.command = "workspace tortoise-svn repostatus";
    statusBarItem.show();
    context.subscriptions.push(statusBarItem);
}

export function deactivate(): void
{
    // Nothing to clean up beyond context.subscriptions.
}

async function getQuickPickItemsFromDir(dirPath: string): Promise<SvnQuickPickItem[]>
{
    const quickPickItems: SvnQuickPickItem[] = [{
        label: dirPath,
        description: dirPath,
        path: dirPath
    }];
    const ignore = vscode.workspace.getConfiguration("TortoiseSVN").get<string[]>("showPath.exclude");
    // Same listing as glob@7 with mark: relative "/" paths, directories ending in "/", no dot entries and
    // alphabetical order. fs.glob also yields the root itself, which is the first item already.
    const files: string[] = [];
    for await (const entry of fs.promises.glob("**", { cwd: dirPath, withFileTypes: true, exclude: Array.isArray(ignore) ? ignore : [] }))
    {
        const relative = path.relative(dirPath, path.join(entry.parentPath, entry.name)).replaceAll("\\", "/");
        if (relative !== "")
            files.push(entry.isDirectory() ? `${relative}/` : relative);
    }
    files.sort((a, b) => a.localeCompare(b, "en"));
    for (const file of files)
    {
        let lastSep = file.lastIndexOf("/") + 1;
        if (lastSep === file.length)
            lastSep = 0;
        quickPickItems.push({
            label: file.substring(lastSep),
            description: file.substring(0, lastSep),
            path: path.join(dirPath, file)
        });
    }
    return quickPickItems;
}

class UriInfo
{
    path: string;
    isDirectory: boolean;
    isFile: boolean;

    constructor(uri?: string)
    {
        this.path = uri || getWorkspaceRootForPath() || "";
        const stat: fs.Stats = fs.statSync(this.path);
        this.isFile = stat.isFile();
        this.isDirectory = stat.isDirectory();
    }

    public getActionQuickPickItem(): SvnQuickPickItem[]
    {
        const actions = this.isFile ? FILE_ACTIONS : DIRECTORY_ACTIONS;
        return actions.map<SvnQuickPickItem>(action => ({
            label: "svn " + action,
            description: this.path,
            path: this.path,
            action: action
        }));
    }
}
