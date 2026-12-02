"use strict";

export type SvnStatusKind =
    "modified"
    | "added"
    | "deleted"
    | "missing"
    | "replaced"
    | "conflicted"
    | "unversioned"
    | "ignored";

export interface SvnEntry {
    fsPath: string;
    kind: SvnStatusKind;
}
