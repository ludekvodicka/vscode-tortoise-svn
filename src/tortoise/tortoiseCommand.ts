import * as vscode from "vscode";
import * as child_process from "child_process";
import * as path from "path";
import * as fs from "fs";

export function fileExists(filePath: string): boolean
{
    if (!filePath)
        return false;
    try
    {
        return fs.statSync(filePath).isFile();
    }
    catch
    {
        return false;
    }
}

// Resolve TortoiseProc.exe with several independent strategies, in order of
// reliability, so that a single failing mechanism (e.g. `reg query` being
// unavailable inside the VS Code extension host) does not break the extension.
export function resolveTortoiseSVNProcExePath(log: (msg: string) => void): string
{
    // 1. Explicit user setting wins — skip all auto-detection.
    const configured = vscode.workspace.getConfiguration("TortoiseSVN").get<string>("tortoiseSVNProcExePath") || "";
    if (configured)
    {
        log(`Using configured path: ${configured} (exists: ${fileExists(configured)})`);
        return configured;
    }

    // 2. Probe well-known install locations. Fast, no subprocess, works even
    //    when `reg`/`cmd.exe` cannot be spawned from the extension host.
    const bases = [process.env["ProgramW6432"], process.env["ProgramFiles"], process.env["ProgramFiles(x86)"]];
    const candidates = bases
        .filter((base): base is string => !!base)
        .map(base => path.join(base, "TortoiseSVN", "bin", "TortoiseProc.exe"));
    for (const candidate of candidates)
    {
        if (fileExists(candidate))
        {
            log(`Found via known install path: ${candidate}`);
            return candidate;
        }
    }
    log(`Not found in known install paths: ${candidates.join(", ") || "(none)"}`);

    // 3. Registry fallback — try both the native and the 32-bit (WOW6432Node) views.
    const regCommands = [
        "reg query HKEY_LOCAL_MACHINE\\SOFTWARE\\TortoiseSVN /v ProcPath",
        "reg query HKEY_LOCAL_MACHINE\\SOFTWARE\\WOW6432Node\\TortoiseSVN /v ProcPath"
    ];
    for (const cmd of regCommands)
    {
        try
        {
            const result = child_process.execSync(cmd, { windowsHide: true }).toString();
            const match = result.match(/REG_SZ\s+(.+\.exe)/i);
            if (match)
            {
                const found = match[1].trim();
                log(`Found via registry: ${found} (exists: ${fileExists(found)})`);
                return found;
            }
        }
        catch (error)
        {
            log(`Registry query failed [${cmd}]: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    log("TortoiseProc.exe could not be located by any strategy.");
    return "";
}

export class TortoiseCommand
{
    private tortoiseSVNProcExePath: string;
    private outputChannel: vscode.OutputChannel;
    private onFinished: () => void;

    constructor(outputChannel: vscode.OutputChannel, onFinished?: () => void)
    {
        this.outputChannel = outputChannel;
        this.onFinished = onFinished || (() => undefined);
        this.tortoiseSVNProcExePath = resolveTortoiseSVNProcExePath(msg => this._log(msg));
    }

    private _log(msg: string): void
    {
        this.outputChannel.appendLine(msg);
    }

    public tortoiseSVNProcExePathIsExist(): boolean
    {
        return fileExists(this.tortoiseSVNProcExePath);
    }

    // Re-resolve on demand if the cached path is no longer valid (e.g. TortoiseSVN
    // was installed/updated after the extension activated). Avoids forcing a full
    // VS Code restart for the path to be picked up.
    private _ensurePath(): boolean
    {
        if (this.tortoiseSVNProcExePathIsExist())
            return true;
        this._log(`Cached TortoiseProc.exe path invalid ("${this.tortoiseSVNProcExePath}") — re-resolving.`);
        this.tortoiseSVNProcExePath = resolveTortoiseSVNProcExePath(msg => this._log(msg));
        return this.tortoiseSVNProcExePathIsExist();
    }

    private _getTargetPath(fileUri: string): string
    {
        if (fileUri)
            return fileUri;
        if (vscode.window.activeTextEditor?.document)
            return vscode.window.activeTextEditor.document.fileName;
        return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || "";
    }

    private _getCommand(action: string, fileUri: string): string
    {
        const closeonend = vscode.workspace.getConfiguration("TortoiseSVN").get<boolean>("autoCloseUpdateDialog") ? 3 : 0;
        const targetPath = this._getTargetPath(fileUri);
        return `"${this.tortoiseSVNProcExePath}" /command:${action} /path:"${targetPath}" /closeonend:${closeonend}`;
    }

    exec(action: string, fileUri: string): void
    {
        const fileSave: PromiseLike<unknown> = action === "revert"
            ? vscode.workspace.saveAll()
            : Promise.resolve();

        void Promise.resolve(fileSave).then(() =>
        {
            if (!this._ensurePath())
            {
                this._log("Aborting: no valid TortoiseProc.exe path could be resolved.");
                void vscode.window.showErrorMessage(
                    "TortoiseProc.exe not found. Set \"TortoiseSVN.tortoiseSVNProcExePath\" in settings (see the \"TortoiseSVN\" output channel for details)."
                );
                return;
            }
            const command = this._getCommand(action, fileUri);
            this._log(`Executing: ${command}`);
            child_process.exec(command, (error) =>
            {
                if (error)
                {
                    this._log(`Command failed: ${error.message}`);
                    if (!this.tortoiseSVNProcExePathIsExist())
                    {
                        void vscode.window.showErrorMessage(
                            "TortoiseProc.exe not found. Set \"TortoiseSVN.tortoiseSVNProcExePath\" in settings (see the \"TortoiseSVN\" output channel for details)."
                        );
                    }
                }
                // The dialog has closed: commit, update and revert all change the working copy.
                this.onFinished();
            });
        });
    }
}
