# Plan: SVN status inside our TortoiseSVN extension

Explorer decorations, Source Control panel and quick diff, so that one extension replaces
`johnstoncode.svn-scm`, `rinrab.subversion`, `codetypess.svn-tree`,
`haydnevans.vs-code-svn-explorer`, `eliean.vscode-svn` and `spmeesseman.svn-scm-ext`.

## Problem

Projects under `Q:\ApplicationsNodeJs` are versioned in both Git and SVN. Git is the AI checkpoint
lane and is committed continuously, so the VS Code Git integration is disabled: its decorations do
not describe the state a human needs to review. SVN is the lane that matters, and VS Code shows
nothing about it in the Explorer.

The usual VS Code workspace root is a **subdirectory** of the SVN working copy:

```
Q:\ApplicationsNodeJs          <- SVN working copy root (.svn lives here)
├── AppJamatV3                 <- the folder actually opened in VS Code
├── TheGame
└── ...
```

Every candidate extension was tried against this layout:

| Extension | Result |
|---|---|
| `johnstoncode.svn-scm` | SCM panel and gutter work, no Explorer decorations at all |
| `haydnevans.vs-code-svn-explorer` | did nothing |
| `codetypess.svn-tree` | SVN calls fine, no usable Explorer decorations |
| `rinrab.subversion` | decorations work only when the workspace root **is** the WC root; in the nested layout part of the files listed in Pending Changes get no badge |

`rinrab.subversion` has no public repository, ships a minified platform-specific bundle, and is
therefore not forkable. All three others are MIT, but the code worth taking is small enough to
write cleanly.

## Root cause of the nested-workspace failures

Those extensions resolve file paths through the **working copy root** reported by `svn info`, then
try to rebase them onto the workspace folder. That conversion is where the paths get lost.

It is avoidable entirely: run `svn status` with `cwd` set to each workspace folder. SVN locates the
parent working copy itself and returns paths **relative to that cwd**, so the only operation needed
is `path.resolve(cwd, entry.path)`. No repository root, no rebasing.

Measured in `Q:\ApplicationsNodeJs\AppJamatV3` (WC root `Q:\ApplicationsNodeJs`):

```
svn status --xml --no-ignore   ->  23 entries, 4.5 KB, 63 ms
```

`--no-ignore` reports an ignored directory as a **single entry** and does not descend into it, so
`node_modules`, `.git` and `out` cost one entry each. Full-tree scanning is not a concern.

## Decisions taken

1. Build all three layers (decorations, Source Control panel, quick diff) into our extension.
2. Show unversioned files, honour `svn:ignore`, and paint ignored entries grey.
3. Propagate status to parent directories so a collapsed folder still signals a change.
4. Refresh periodically as well as on events, because files are also changed outside VS Code by AI
   sessions.
5. Changelists, branch/tag switching, incoming changes, patches, conflict resolution and blame stay
   out of scope: those are done through TortoiseSVN dialogs, which this extension already launches.

## Architecture

One status engine, three consumers. This is the reason to have it in a single extension: three
separate extensions each run their own `svn status` poll over the same tree.

```
SvnStatusService  (svn status --xml --no-ignore per workspace folder, cached, debounced)
   |-- SvnDecorationProvider      -> Explorer badges + colors
   |-- SvnSourceControlManager    -> Source Control panel groups
   `-- SvnBaseContentProvider     -> quick diff / gutter (svn cat -r BASE)
```

### Files

| File | Role |
|---|---|
| `src/extension.ts` | activation and wiring only |
| `src/tortoise/tortoiseCommand.ts` | existing `TortoiseCommand` moved out of `extension.ts` |
| `src/svn/svnCli.ts` | runs `svn` with a given cwd, returns stdout, surfaces failures to the output channel |
| `src/svn/svnStatus.types.ts` | `SvnEntryStatus`, `SvnStatusSnapshot` |
| `src/svn/svnStatusService.ts` | scan, parse, cache, debounce, refresh triggers, change event |
| `src/features/svnDecorationProvider.ts` | `FileDecorationProvider` |
| `src/features/svnSourceControlManager.ts` | one `SourceControl` per workspace folder |
| `src/features/svnBaseContentProvider.ts` | `TextDocumentContentProvider` for scheme `tsvn-base` |
| `src/util/pathKey.ts` | path normalisation used as the cache key |

New dependency: `fast-xml-parser` (exact version pinned when implementing). Hand-rolled parsing is
rejected because paths may contain XML entities.

### Status mapping

`wc-status/@item` plus `@props`, rendered with the `gitDecoration.*` theme colors so the result
matches what the Git integration used to look like and stays theme-aware.

| SVN item | Badge | Color token |
|---|---|---|
| `modified` (or `props="modified"`) | `M` | `gitDecoration.modifiedResourceForeground` |
| `added` | `A` | `gitDecoration.addedResourceForeground` |
| `deleted` | `D` | `gitDecoration.deletedResourceForeground` |
| `missing` | `!` | `gitDecoration.deletedResourceForeground` |
| `replaced` | `R` | `gitDecoration.modifiedResourceForeground` |
| `conflicted` | `C` | `gitDecoration.conflictingResourceForeground` |
| `unversioned` | `?` | `gitDecoration.untrackedResourceForeground` |
| `ignored` | `I` | `gitDecoration.ignoredResourceForeground` |
| anything else | none | logged once to the output channel |

The last row is deliberate. `item` is input from an external tool, not a closed internal union, so
an unknown value must not throw; it is logged and left undecorated.

Parent propagation uses `FileDecoration.propagate = true` rather than a manual walk up the tree.
Ignored entries do not propagate.

### Refresh triggers

- extension activation and workspace folder changes
- `onDidSaveTextDocument`
- `FileSystemWatcher` create and delete, ignored directories excluded
- `onDidChangeWindowState` when the window regains focus
- after any TortoiseProc command exits, since commit, update and revert change the state
- periodic timer, default 30 s, configurable, 0 disables it
- manual command `tortoise-svn.status.refresh`

Scans are debounced at 300 ms and single-flighted per workspace folder.

### Source Control panel

One `SourceControl` per workspace folder, id `tortoise-svn`, groups: Changes, Unversioned,
Conflicts, the last two hidden when empty. `count` reflects the changed resources.

The commit input box is hidden: commits go through the TortoiseSVN dialog, which is the point of
this extension. Title menu gets Commit, Update, Refresh; the resource context menu gets Diff,
Revert, Add, Log, Blame, all routed to the existing `TortoiseProc` commands. Clicking a resource
opens a diff against BASE.

### Quick diff

`sourceControl.quickDiffProvider.provideOriginalResource` maps a versioned file to
`tsvn-base:<path>`, and the content provider answers with `svn cat -r BASE <path>`, cached and
invalidated on save and on every status refresh. Unversioned and ignored files return nothing.

The scheme is `tsvn-base`, not `svn`, because `svn-scm` already owns `svn`.

### Configuration

| Key | Default | Meaning |
|---|---|---|
| `TortoiseSVN.status.enabled` | `true` | master switch for all three layers |
| `TortoiseSVN.status.showIgnored` | `true` | grey `I` badges |
| `TortoiseSVN.status.refreshIntervalSeconds` | `30` | `0` turns the timer off |

## Acceptance criteria

1. Workspace `Q:\ApplicationsNodeJs\AppJamatV3`, WC root `Q:\ApplicationsNodeJs`: every entry
   returned by `svn status --xml --no-ignore` carries a badge in the Explorer, including
   `app-client-ui/vitest.workspace.ts`, the file `rinrab.subversion` misses.
2. Workspace `Q:\ApplicationsNodeJs` (root == WC root): same result.
3. A multi-root workspace containing both decorates both folders correctly.
4. `node_modules`, `.git` and `out` show a single grey `I` badge each; no descent into them, scan
   stays under ~150 ms.
5. A collapsed folder containing a modified file is colored.
6. Source Control lists the same set the Explorer decorates; clicking a file opens a diff against
   BASE; the commit button opens the TortoiseSVN dialog.
7. The gutter marks changed lines in a modified file.
8. A file changed outside VS Code appears within one refresh interval without any interaction.
9. After a TortoiseSVN revert, badges, panel and gutter all clear.
10. With `svn-scm` disabled, nothing used in the daily workflow is missing.

## Rollout

1. Layer A (decorations), verify against criteria 1 to 5.
2. Layer B (Source Control panel), criteria 6.
3. Layer C (quick diff), criteria 7.
4. Build the VSIX, install, disable `johnstoncode.svn-scm`, run for a while.
5. Uninstall `rinrab.subversion`, `codetypess.svn-tree`, `haydnevans.vs-code-svn-explorer`,
   `eliean.vscode-svn`, `spmeesseman.svn-scm-ext`, then `johnstoncode.svn-scm`.

Two SCM providers must not run at once: the Source Control panel would show duplicate sections and
two quick diff providers would compete.

## Alternatives rejected

- **Fork `rinrab.subversion` and fix the path mapping.** No repository, minified platform-specific
  bundle. Only realistic action there is an upstream bug report.
- **Fork `codetypess.svn-tree`.** MIT and forkable, but it carries a tree view we do not want, and
  the decoration layer would still have to be written.
- **Keep `svn-scm` for the panel and add only decorations.** Two extensions polling the same tree,
  and the SCM actions keep pointing at svn-scm's own commit flow instead of the TortoiseSVN dialogs.
