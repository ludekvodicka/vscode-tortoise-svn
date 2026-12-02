import * as vscode from "vscode";
import * as child_process from "child_process";
import * as fs from "fs";
import * as path from "path";

export class SvnCli
{
    private static readonly maxBufferConst = 32 * 1024 * 1024;

    private readonly log: (message: string) => void;
    private svnExePath = "";

    constructor(log: (message: string) => void)
    {
        this.log = log;
    }

    public run(args: string[], cwd: string): Promise<string>
    {
        return new Promise<string>((resolve, reject) =>
        {
            const exe = this.resolveSvnExePath();
            child_process.execFile(
                exe,
                args,
                { cwd: cwd, maxBuffer: SvnCli.maxBufferConst, windowsHide: true, encoding: "utf8" },
                (error, stdout, stderr) =>
                {
                    if (error)
                    {
                        reject(new Error(`${exe} ${args.join(" ")} (cwd: ${cwd}) failed: ${stderr || error.message}`));
                        return;
                    }
                    resolve(stdout);
                }
            );
        });
    }

    // The extension host inherits its PATH from the process that launched VS Code, which is not
    // guaranteed to be the shell where `svn --version` works, so fall back to the known install
    // locations before giving up.
    private resolveSvnExePath(): string
    {
        if (this.svnExePath)
            return this.svnExePath;

        const configured = vscode.workspace.getConfiguration("TortoiseSVN").get<string>("svnExePath") || "";
        if (configured)
        {
            this.svnExePath = configured;
            this.log(`Using configured svn executable: ${configured}`);
            return this.svnExePath;
        }

        const bases = [process.env["ProgramW6432"], process.env["ProgramFiles"], process.env["ProgramFiles(x86)"]];
        const candidates = bases
            .filter((base): base is string => !!base)
            .map(base => path.join(base, "TortoiseSVN", "bin", "svn.exe"));
        for (const candidate of candidates)
        {
            if (SvnCli.fileExists(candidate))
            {
                this.svnExePath = candidate;
                this.log(`Using svn executable: ${candidate}`);
                return this.svnExePath;
            }
        }

        this.svnExePath = "svn";
        this.log("svn.exe not found in known install paths, falling back to \"svn\" on PATH.");
        return this.svnExePath;
    }

    private static fileExists(filePath: string): boolean
    {
        try
        {
            return fs.statSync(filePath).isFile();
        }
        catch
        {
            return false;
        }
    }
}
