'use strict';
import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import glob = require('glob');
import { TortoiseCommand } from './tortoise/tortoiseCommand';
import { SvnCli } from './svn/svnCli';
import { SvnStatusService } from './svn/svnStatusService';
import { SvnDecorationProvider } from './features/svnDecorationProvider';
import { SvnBaseContentProvider } from './features/svnBaseContentProvider';
import { SvnSourceControlManager } from './features/svnSourceControlManager';
import { SvnStatusFeatures } from './features/svnStatusFeatures';

const DIRECTORY_ACTIONS: string[] = [
    'update', 'commit', 'revert', 'cleanup', 'log', 'add', 'diff',
    'lock', 'unlock', 'merge', 'repostatus', 'repobrowser', 'switch',
    'resolve', 'createpatch', 'revisiongraph', 'properties', 'shelve', 'unshelve'
];

const FILE_ACTIONS: string[] = [
    'update', 'commit', 'revert', 'cleanup', 'log', 'add', 'blame', 'diff',
    'lock', 'unlock', 'repostatus', 'resolve', 'conflicteditor',
    'createpatch', 'rename', 'remove', 'properties'
];

interface SvnQuickPickItem extends vscode.QuickPickItem {
    action?: string;
    path: string;
}

// Find the workspace folder that contains the given path
function getWorkspaceRootForPath(fsPath?: string): string | undefined {
    if (fsPath) {
        let folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(fsPath));
        if (folder) {
            return folder.uri.fsPath;
        }
    }
    // Fallback: active editor's workspace folder, then first folder
    let activeUri = vscode.window.activeTextEditor?.document.uri;
    if (activeUri) {
        let folder = vscode.workspace.getWorkspaceFolder(activeUri);
        if (folder) {
            return folder.uri.fsPath;
        }
    }
    return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
}

// A command can be invoked from the Explorer (Uri), from the Source Control panel
// (SourceControlResourceState) or from a Source Control title bar (SourceControl).
function toFsPath(arg?: any): string | undefined {
    if (!arg) {
        return undefined;
    }
    if (arg instanceof vscode.Uri) {
        return arg.fsPath;
    }
    if (arg.resourceUri instanceof vscode.Uri) {
        return arg.resourceUri.fsPath;
    }
    if (arg.rootUri instanceof vscode.Uri) {
        return arg.rootUri.fsPath;
    }
    return undefined;
}

export function activate(context: vscode.ExtensionContext) {
    let outputChannel = vscode.window.createOutputChannel('TortoiseSVN');
    context.subscriptions.push(outputChannel);
    let log = (message: string) => outputChannel.appendLine(message);

    let svnCli = new SvnCli(log);
    let statusService = new SvnStatusService(svnCli, log);
    context.subscriptions.push(statusService);

    let tortoiseCommand = new TortoiseCommand(outputChannel, () => statusService.refresh());

    let decorationProvider = new SvnDecorationProvider(statusService);
    context.subscriptions.push(decorationProvider);

    let baseContentProvider = new SvnBaseContentProvider(svnCli, statusService, log);
    context.subscriptions.push(baseContentProvider);
    context.subscriptions.push(vscode.workspace.registerTextDocumentContentProvider(
        SvnBaseContentProvider.schemeConst, baseContentProvider));

    let sourceControlManager = new SvnSourceControlManager(statusService, baseContentProvider);
    context.subscriptions.push(sourceControlManager);
    sourceControlManager.start();

    let statusFeatures = new SvnStatusFeatures(decorationProvider, sourceControlManager);
    context.subscriptions.push(statusFeatures);
    statusFeatures.start();

    statusService.start();

    DIRECTORY_ACTIONS.forEach((action) => {
        let disposable = vscode.commands.registerCommand(`workspace tortoise-svn ${action}`, (arg?: any) => {
            tortoiseCommand.exec(action, toFsPath(arg) || getWorkspaceRootForPath());
        });
        context.subscriptions.push(disposable);
    });

    FILE_ACTIONS.forEach((action) => {
        let disposable = vscode.commands.registerCommand(`file tortoise-svn ${action}`, (arg?: any) => {
            let filePath = toFsPath(arg) || vscode.window.activeTextEditor?.document.uri.fsPath;
            if (!filePath) {
                vscode.window.showWarningMessage('This command requires an open file in the text editor.');
                return;
            }
            tortoiseCommand.exec(action, filePath);
        });
        context.subscriptions.push(disposable);
    });

    let disposableNeedChoose = vscode.commands.registerCommand('tortoise-svn ...', (arg?: any) => {
        let uriInfo = new UriInfo(toFsPath(arg));
        let actionQuickPickItems = uriInfo.getActionQuickPickItem();
        vscode.window.showQuickPick<SvnQuickPickItem>(actionQuickPickItems).then((quickPickItem) => {
            if (quickPickItem) {
                tortoiseCommand.exec(quickPickItem.action, quickPickItem.path);
            }
        });
    });
    context.subscriptions.push(disposableNeedChoose);

    let disposableDropdown = vscode.commands.registerCommand('tortoise-svn ...(select path)', () => {
        let rootPath = getWorkspaceRootForPath();
        if (!rootPath) {
            vscode.window.showWarningMessage('No workspace folder open.');
            return;
        }
        getQuickPickItemsFromDir(rootPath).then(quickPickItems => {
            return vscode.window.showQuickPick<SvnQuickPickItem>(quickPickItems);
        }).then(selectedPath => {
            if (!selectedPath) {
                return;
            }
            let uriInfo = new UriInfo(selectedPath.path);
            let actionQuickPickItems = uriInfo.getActionQuickPickItem();
            vscode.window.showQuickPick<SvnQuickPickItem>(actionQuickPickItems).then((action) => {
                if (action) {
                    tortoiseCommand.exec(action.action, action.path);
                }
            });
        });
    });
    context.subscriptions.push(disposableDropdown);

    // Context menu commands — short titles, URI-aware
    const CONTEXT_ACTIONS: { action: string, id: string }[] = [
        { action: 'update', id: 'tortoise-svn.ctx.update' },
        { action: 'commit', id: 'tortoise-svn.ctx.commit' },
        { action: 'repostatus', id: 'tortoise-svn.ctx.repostatus' },
        { action: 'log', id: 'tortoise-svn.ctx.log' },
        { action: 'diff', id: 'tortoise-svn.ctx.diff' },
        { action: 'revert', id: 'tortoise-svn.ctx.revert' },
        { action: 'add', id: 'tortoise-svn.ctx.add' },
        { action: 'cleanup', id: 'tortoise-svn.ctx.cleanup' },
        { action: 'resolve', id: 'tortoise-svn.ctx.resolve' },
        { action: 'blame', id: 'tortoise-svn.ctx.blame' },
    ];
    CONTEXT_ACTIONS.forEach(({ action, id }) => {
        let disposable = vscode.commands.registerCommand(id, (arg?: any) => {
            let target = toFsPath(arg);
            tortoiseCommand.exec(action, target || getWorkspaceRootForPath(target));
        });
        context.subscriptions.push(disposable);
    });

    // Workspace-level action picker — detects correct workspace folder from context
    let disposableWorkspaceCtx = vscode.commands.registerCommand('tortoise-svn.ctx.workspace', (arg?: any) => {
        let rootPath = getWorkspaceRootForPath(toFsPath(arg));
        if (!rootPath) {
            vscode.window.showWarningMessage('No workspace folder open.');
            return;
        }
        let uriInfo = new UriInfo(rootPath);
        let actionQuickPickItems = uriInfo.getActionQuickPickItem();
        vscode.window.showQuickPick<SvnQuickPickItem>(actionQuickPickItems).then((quickPickItem) => {
            if (quickPickItem) {
                tortoiseCommand.exec(quickPickItem.action, quickPickItem.path);
            }
        });
    });
    context.subscriptions.push(disposableWorkspaceCtx);

    // TortoiseSVN settings dialog
    let disposableSettings = vscode.commands.registerCommand('tortoise-svn.settings', () => {
        tortoiseCommand.exec('settings', '');
    });
    context.subscriptions.push(disposableSettings);

    context.subscriptions.push(vscode.commands.registerCommand('tortoise-svn.status.refresh', () => {
        statusService.refresh();
    }));

    // Status bar item — click to open Check for Modifications
    let statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 0);
    statusBarItem.text = '$(source-control) SVN';
    statusBarItem.tooltip = 'SVN: Check for Modifications';
    statusBarItem.command = 'workspace tortoise-svn repostatus';
    statusBarItem.show();
    context.subscriptions.push(statusBarItem);
}

export function deactivate() {
}

function getQuickPickItemsFromDir(dirPath: string): Promise<SvnQuickPickItem[]> {
    return new Promise<SvnQuickPickItem[]>((resolve, reject) => {
        let quickPickItems: SvnQuickPickItem[] = [{
            label: dirPath,
            description: dirPath,
            path: dirPath
        }];
        let ignore: any = vscode.workspace.getConfiguration('TortoiseSVN').get('showPath.exclude');
        let options: any = { cwd: dirPath, mark: true };
        if (Array.isArray(ignore) && ignore.length > 0) {
            options.ignore = ignore;
        }
        glob('**', options, (err, paths) => {
            if (err) {
                reject(err);
                return;
            }
            paths.forEach(file => {
                let lastSep = file.lastIndexOf('/') + 1;
                if (lastSep === file.length) {
                    lastSep = 0;
                }
                quickPickItems.push({
                    label: file.substring(lastSep),
                    description: file.substring(0, lastSep),
                    path: path.join(dirPath, file)
                });
            });
            resolve(quickPickItems);
        });
    });
}

class UriInfo {
    path: string;
    isDirectory: boolean;
    isFile: boolean;

    constructor(uri?: string) {
        this.path = uri || getWorkspaceRootForPath() || '';
        let stat: fs.Stats = fs.statSync(this.path);
        this.isFile = stat.isFile();
        this.isDirectory = stat.isDirectory();
    }

    public getActionQuickPickItem(): SvnQuickPickItem[] {
        let actions: string[];
        if (this.isFile) {
            actions = FILE_ACTIONS;
        } else {
            actions = DIRECTORY_ACTIONS;
        }
        return actions.map<SvnQuickPickItem>(action => ({
            label: 'svn ' + action,
            description: this.path,
            path: this.path,
            action: action
        }));
    }
}
