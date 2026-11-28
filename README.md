# TortoiseSVN for VS Code

VS Code extension for [TortoiseSVN](https://tortoisesvn.net/) integration on Windows.

Rewritten fork of [TangYanxin/vscode-tortoise-svn](https://github.com/TangYanxin/vscode-tortoise-svn) (abandoned since 2017). Modernized build, all missing TortoiseSVN commands, context menu submenu, multi-root workspace support, status bar integration, and bug fixes.

Since 0.4.0 it also reads the working copy itself: SVN status decorations in the Explorer, a Source
Control panel and quick diff marks in the editor gutter, including the case where the opened folder
is a subdirectory of the working copy root.

## Installation

Not published on the Marketplace. Download the `.vsix` from
[Releases](https://github.com/ludekvodicka/vscode-tortoise-svn/releases) and install it:

```
code --install-extension tortoise-svn-0.4.4.vsix
```

Or in VS Code: `Ctrl+Shift+P` > `Extensions: Install from VSIX...` > select the file.

### Build from source

```bash
git clone https://github.com/ludekvodicka/vscode-tortoise-svn.git
cd vscode-tortoise-svn
pnpm install
pnpm run check
pnpm exec vsce package --no-dependencies
code --install-extension tortoise-svn-*.vsix
```

## Requirements

**Windows only.** Requires [TortoiseSVN](https://tortoisesvn.net/) installed.

- **Commands and dialogs** need `TortoiseProc.exe`, auto-detected from the install directory and the
  registry. If detection fails, set `TortoiseSVN.tortoiseSVNProcExePath`.
- **Status decorations, Source Control panel and quick diff** need `svn.exe`, which TortoiseSVN
  installs only when the *command line client tools* feature is selected in its installer. The
  extension looks in the TortoiseSVN install directory first, then on `PATH`. If neither has it, set
  `TortoiseSVN.svnExePath`, or re-run the TortoiseSVN installer and add the command line tools.
  Failures are reported in the **TortoiseSVN** output channel.

## Features

### SVN Status

The Explorer marks every file the way the built-in Git integration used to, driven by `svn status`:

| Badge | Meaning |
|-------|---------|
| `M` | Modified |
| `A` | Added |
| `D` / `!` | Deleted / missing |
| `R` | Replaced |
| `C` | Conflicted |
| `?` | Unversioned |
| `I` | Ignored, greyed out |

The extension contributes its own `tortoiseSvn.*` colours, defaulting to the familiar Git palette
and overridable per theme in `workbench.colorCustomizations`. They are deliberately not the
`gitDecoration.*` colours: those are contributed by the built-in Git extension and disappear when it
is disabled. A collapsed folder is coloured when something below it changed.

**Nested working copies are supported.** The opened folder does not have to be the working copy
root: `svn status` runs with the workspace folder as its working directory, and the returned paths
are resolved against that folder, so a project opened as a subdirectory of a large working copy is
decorated correctly.

The status is refreshed on save, on file creation and deletion, when the window regains focus,
after every TortoiseSVN command, and on a timer (30 s by default) that catches changes made outside
the editor. `TortoiseSVN: Refresh SVN Status` forces it.

The timer does not start `svn status` when nothing changed. A commit, update, revert, resolve or add
writes the working copy database `.svn/wc.db`, and a read such as `svn status` does not. Each tick
compares the modification time and size of that database (of the working copy root and of every
directory external) with the values at the last scan, and scans a workspace folder only when they
differ or when VS Code reported a changed file below that folder. A file that VS Code does not
watch (`files.watcherExclude`) and that changes outside the editor shows its new status at the next
scan of its folder, or after `TortoiseSVN: Refresh SVN Status`.

### Source Control Panel

An **SVN** provider with **Changes**, **Conflicts** and **Unversioned** groups. Clicking a file
opens a diff against BASE. The title bar and the file context menu open the matching TortoiseSVN
dialogs, which is where commits are made; the panel has no commit message box of its own.

### Quick Diff

Changed lines are marked in the editor gutter against the BASE revision. A file that has no BASE yet,
added or unversioned, is diffed against empty content, so it is marked over its whole length.

Those whole-file marks use the changed colour rather than the added one. VS Code classifies a change
as added only when no original line takes part in it, and an empty original is still a document with
one line, so the first line always collides. The built-in Git integration sidesteps this by drawing
nothing for untracked files; here a visible mark was preferred over none.

Ignored files get no marks.

### Context Menu

Right-click in the explorer or editor shows a **TortoiseSVN** submenu:

- **Update**, **Commit**, **Check for Modifications**, **Log**, **Diff**
- **Revert**, **Add**, **Cleanup**, **Resolve**, **Blame**
- **SVN ... (Select Action)** — full action picker for the clicked item
- **Workspace SVN ... (Select Action)** — action picker for the workspace root
- **TortoiseSVN: Settings**

All actions operate on the right-clicked item.

### Keybindings

| Shortcut | Command |
|----------|---------|
| `Alt+S U` | SVN Update |
| `Alt+S C` | SVN Commit |
| `Alt+S L` | SVN Log |
| `Alt+S R` | SVN Revert |
| `Alt+S D` | SVN Diff |
| `Alt+S F` | SVN Check for Modifications |
| `Alt+S S` | SVN ... (Select Action) |
| `Alt+S M` | SVN ... (Select Path) |

### Status Bar

A clickable **SVN** item in the status bar opens "Check for Modifications".

### Multi-root Workspace

Commands automatically detect which workspace folder the target file belongs to.

### All Commands

**Workspace** (operate on workspace root): Update, Commit, Log, Revert, Cleanup, Add, Diff, Lock, Unlock, Merge, Check for Modifications, Repository Browser, Switch, Resolve, Create Patch, Revision Graph, Properties, Shelve, Unshelve

**File** (operate on active file): Update, Commit, Log, Revert, Cleanup, Add, Blame, Diff, Lock, Unlock, Check for Modifications, Resolve, Conflict Editor, Create Patch, Rename, Remove, Properties

## Settings

| Setting | Default | Description |
|---------|---------|-------------|
| `TortoiseSVN.autoCloseUpdateDialog` | `false` | Auto-close dialog when no errors/conflicts |
| `TortoiseSVN.tortoiseSVNProcExePath` | `""` | Manual path to TortoiseProc.exe (auto-detected if empty) |
| `TortoiseSVN.showPath.exclude` | `["**/{node_modules,bower_components}/**"]` | Glob patterns to exclude from path picker |
| `TortoiseSVN.svnExePath` | `""` | Manual path to svn.exe (auto-detected if empty) |
| `TortoiseSVN.status.enabled` | `true` | Master switch for reading SVN status |
| `TortoiseSVN.status.explorerDecorations` | `true` | Badges and colors in the Explorer |
| `TortoiseSVN.status.sourceControl` | `true` | The SVN provider in the Source Control panel |
| `TortoiseSVN.status.quickDiff` | `true` | Changed line marks in the editor gutter |
| `TortoiseSVN.status.showIgnored` | `true` | Grey `I` badge on ignored files and folders |
| `TortoiseSVN.status.refreshIntervalSeconds` | `30` | Periodic check of the working copy database, `0` disables it |

## Change Log

### Version 0.4.4
* Bundle the extension into a single `out/extension.cjs` file with esbuild (smaller VSIX without `node_modules`)
* Migrate build and tooling to pnpm, Node 24+, TypeScript 6 strict mode, type-aware Oxlint, and Vitest unit tests

### Version 0.4.3
* The periodic refresh starts `svn status` only when the working copy database or a file below the folder changed since the last scan; an idle tick costs a few file stats

### Version 0.4.2
* A new file is now marked over its whole length in the gutter, instead of showing nothing, in the changed colour rather than the added one
* Ignored files still get no gutter marks

### Version 0.4.1
* Split the single status switch into one setting per feature: `TortoiseSVN.status.explorerDecorations`, `TortoiseSVN.status.sourceControl` and `TortoiseSVN.status.quickDiff`, with `TortoiseSVN.status.enabled` kept as the master switch
* All four take effect immediately, no reload

### Version 0.4.0
* Add SVN status decorations to the Explorer, including a greyed out badge for ignored files, coloured with own `tortoiseSvn.*` colours that default to the Git palette and survive the Git extension being disabled
* Decorations propagate to parent folders
* Works when the opened folder is a subdirectory of the working copy root
* Add a Source Control panel provider with Changes, Conflicts and Unversioned groups, wired to the TortoiseSVN dialogs
* Add quick diff, so changed lines are marked in the editor gutter
* Refresh on save, file creation and deletion, window focus, after every TortoiseSVN command, and on a configurable interval
* Add settings `TortoiseSVN.status.enabled`, `TortoiseSVN.status.showIgnored`, `TortoiseSVN.status.refreshIntervalSeconds` and `TortoiseSVN.svnExePath`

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
* apply command to the select file/directory on explorer by use context menu item `SVN ... (Select Action)`
* add new commands for the active file which open in text editor and has focus
* remove `blame` command when target is directory
* modify command name and command title, such as `tortoise-svn...` --> `SVN ... (Select Path)`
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

## License

[MIT](https://github.com/ludekvodicka/vscode-tortoise-svn/blob/master/LICENSE)
