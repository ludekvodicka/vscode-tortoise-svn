### Version 0.4.5
* Build with TypeScript 7.0.2 and bundle with `Bun.build` instead of esbuild (esbuild dependency removed); type checking runs through `bun check`
* Source reformatted to the shared style (double quotes, Allman braces) and an unused `glob` import removed; no functional change

### Version 0.4.4
* Bundle the extension into a single CommonJS file (`out/extension.cjs`) with esbuild so the VSIX no longer ships `node_modules`
* Modernize the build and tooling to pnpm 12, Node 24+, TypeScript 6 (`strict: true`), type-aware Oxlint, and Vitest unit tests for `SvnStatusService`
* Tighten `.gitignore` and `.vscodeignore` to exclude local/private files from Git and VSIX packages

### Version 0.4.3
* The periodic refresh no longer starts `svn status` when nothing changed. Each tick compares the modification time and size of the working copy database (`.svn/wc.db` and `.svn/wc.db-wal` of the working copy root and of every directory external) with the values at the last scan, and scans a workspace folder only when they differ or when a file below that folder changed since then. An idle tick costs a few file stats instead of one `svn.exe` per workspace folder
* Saving a file and regaining window focus use the same check; `TortoiseSVN: Refresh SVN Status`, a finished TortoiseSVN command and a changed `TortoiseSVN.status` setting still scan every folder
* A folder that is not inside a working copy is no longer passed to `svn status` on every tick

### Version 0.4.2
* A new file is now marked over its whole length in the gutter, instead of showing nothing. Added and unversioned files have no BASE revision, so they are diffed against empty content rather than being skipped by the quick diff
* Those marks are drawn in the changed colour, not the added one: VS Code treats a change as added only when no original line takes part in it, and an empty original still has one line
* Ignored files still get no gutter marks

### Version 0.4.1
* Split the single status switch into one setting per feature: `TortoiseSVN.status.explorerDecorations`, `TortoiseSVN.status.sourceControl` and `TortoiseSVN.status.quickDiff`, with `TortoiseSVN.status.enabled` kept as the master switch
* All four take effect immediately, no reload: turning Explorer decorations off unregisters the decoration provider, turning the Source Control provider off disposes it

### Version 0.4.0
* Add SVN status decorations to the Explorer: `M`, `A`, `D`, `!`, `R`, `C`, `?` and a greyed out `I` for ignored, coloured with own `tortoiseSvn.*` colours that default to the Git palette and survive the Git extension being disabled
* Decorations propagate to parent folders, so a collapsed folder still shows that something below it changed
* Works when the opened folder is a subdirectory of the working copy root: `svn status` runs with the workspace folder as its working directory and paths are resolved against it, never against the working copy root
* Add a Source Control panel provider with Changes, Conflicts and Unversioned groups; clicking a file opens a diff against BASE, and the panel actions open the matching TortoiseSVN dialogs
* Add quick diff, so changed lines are marked in the editor gutter (BASE served through the `tsvn-base` scheme)
* Refresh on save, on file create and delete, on window focus, after every TortoiseSVN command, and on a configurable interval (default 30 s) for changes made outside the editor
* Add settings `TortoiseSVN.status.enabled`, `TortoiseSVN.status.showIgnored`, `TortoiseSVN.status.refreshIntervalSeconds` and `TortoiseSVN.svnExePath`
* Restore an activation event (`onStartupFinished`): status decorations must exist before any command is invoked

### Version 0.3.0
* Add all missing TortoiseSVN commands: repository browser, switch, resolve, conflict editor, create patch, revision graph, rename, remove, properties, shelve, unshelve
* Add TortoiseSVN Settings command (opens TortoiseSVN's own settings dialog)
* Add "TortoiseSVN" submenu to explorer and editor right-click context menus with clean action names (Update, Commit, Check for Modifications, Log, Diff, Revert, Add, Cleanup, Resolve, Blame)
* Add "Workspace SVN ... (Select Action)" to context submenu for workspace-wide operations
* Context menu commands now operate on the right-clicked item, not always workspace root
* Add SVN status bar item (click to open Check for Modifications)
* Multi-root workspace support — commands detect which workspace folder the target file belongs to
* Replace deprecated `vscode.workspace.rootPath` with `vscode.workspace.workspaceFolders`
* Fix subscription memory leak in "Select Path" command handler
* Fix glob error crash (now properly rejects instead of throwing)
* Remove dead code, replace deprecated `String.substr()`
* Remove `*` activation event (VS Code 1.74+ infers from commands)
* Improve registry detection of TortoiseProc.exe

### Version 0.2.0
* Add "Check for Modifications" command (`repostatus`) for both workspace and file scope
* Add `alt+s f` keybinding for workspace "Check for Modifications"
* Modernize build: replace deprecated `vscode` dev package with `@types/vscode`, upgrade TypeScript to v5
* Update minimum VS Code engine to 1.60.0

### Version 0.1.1
* when user don't set `TortoiseSVN.tortoiseSVNProcExePath`, get the `TortoiseProc.exe` path from registry 
* postpone check `TortoiseProc.exe` path until command execution

### Version 0.0.7
* fix can't revert unsaved changes
* remove unused package minimatch
* optimize activationEvents in package.json

### Version 0.0.6
* check `TortoiseProc.exe` path. If it is invaild will show a hint

### Version 0.0.5
* `select path`: support setting `glob pattern` to exclude files
* `select path`: improve performance

### Version 0.0.4
* apply command to the select file/directory on explorer by use context menu item `SVN ... (Select Action) `
* add new commands for the active file which open in text editor and has focus
* remove `blame` command when target is directory
* modify command name and command title, such as `tortoise-svn...` -->  `SVN ... (Select Path)`
* remove menu `tortoise-svn log in workspace` from `explorer/context` and `editor/context` 
* improve keybindings configuration
* some bug fixed

### Version 0.0.3
* add command `tortoise-svn...` which can select TortoiseSVN action and target dir or file
* add menu `tortoise-svn...` to `explorer/context` and `editor/context` 
* add `keybindings` `alt+s m`: tortoise-svn...

### Version 0.0.2
* add more menu

### Version 0.0.1
* Initial release