# Status refresh: working copy stamp

## Decision

The periodic status refresh (`TortoiseSVN.status.refreshIntervalSeconds`, default 30 s) keeps its
timer, but a tick starts `svn status` for a workspace folder only when one of these is true:

- the **stamp** of the folder's working copy changed since the folder's last scan;
- VS Code reported a changed, created or deleted file below the folder since that scan.

Otherwise the tick starts no process. Before 0.4.3 every tick ran one `svn status --xml --no-ignore`
per workspace folder per window, also when nothing changed: 53 to 60 `svn.exe` per 180 s were
measured with three VS Code windows open (2026-10-27).

## Why the timer stays

Commit, update, revert, resolve, add and lock change only `.svn/wc.db`. The extension never sees
that file change: `onFileEvent` drops every path that contains `.svn`, and when the workspace folder
is a subdirectory of the working copy root (`Q:/Applications/...`), the root's `.svn` is outside the
watched tree. So a cheap periodic check is still needed for operations done outside VS Code.

## Stamp

- **Root:** the nearest directory upward from the workspace folder that holds `.svn/wc.db`. It is
  looked up once per folder and kept until its `wc.db` disappears.
- **Value:** modification time and size of `.svn/wc.db` and `.svn/wc.db-wal`. The mtime is the
  part that matters: a write often keeps the size (SQLite pages are reused).
- **Reads do not write `wc.db`.** Verified with `svn status`, `svn info` and `svn log`, so the
  extension's own scan never triggers the next one.
- **Externals:** a plain `svn status` also lists the content of externals, and each directory
  external is a working copy with its own `wc.db`. A commit inside an external changes only that
  database, not the parent's (verified). The scan collects every `item="external"` entry, and the
  stamp includes their databases. Paths without a database (intermediate directories, file
  externals) stat as missing and stay constant. The external list comes from the previous scan, so
  a folder with externals is scanned once more right after its first scan.
- **Shared roots:** several workspace folders can share one root. Each stamp is read once per pass
  and each folder is still scanned once when it changes.
- **Recorded before the scan.** A change that lands while `svn status` runs leaves a newer stamp for
  the next tick. A failed scan keeps the stamp, so a permanently failing folder does not start a
  process on every tick; a lock held by another client is released through `wc.db`, which changes
  the stamp.

## Triggers

| Trigger | Behavior |
|---|---|
| Timer tick, window focus, workspace folders changed | Stamp check |
| File event, save | Marks every workspace folder that contains the path, then stamp check |
| `TortoiseSVN: Refresh SVN Status`, finished TortoiseSVN command, `TortoiseSVN.status` setting changed | Scans every folder |

The forced cases cover what the stamp cannot see: `showIgnored` changes the svn arguments, and the
TortoiseSVN settings dialog can change the global ignore list, which lives outside `wc.db`.

## Trade-off

A versioned file that changes outside VS Code in a path that `files.watcherExclude` hides produces
no file event and no `wc.db` change. Its new status appears at the next scan of its folder (any
other file event in that folder, any svn operation, or the refresh command). VS Code's default
`files.watcherExclude` covers only `.git/objects`, `.git/subtree-cache` and `.hg/store`, which are
never versioned in SVN; `files.exclude` does not affect the watcher.

## Entry points

`src/svn/svnStatusService.ts`: `scanFolders`, `workingCopyRoot`, `databaseStamp`, `onFileEvent`.
