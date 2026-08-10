'use strict';
import * as path from 'path';

// Cache keys for paths coming from three different sources (VS Code URIs, svn output,
// workspace folders) only match if separators, trailing slashes and — on Windows, where
// "Q:\x" and "q:\x" are the same file — case are normalised the same way everywhere.
export function pathKey(fsPath: string): string {
    let normalized = path.normalize(fsPath);
    if (normalized.length > 1 && (normalized.endsWith(path.sep) || normalized.endsWith('/'))) {
        normalized = normalized.slice(0, -1);
    }
    return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

export function isInside(parentFsPath: string, childFsPath: string): boolean {
    let parent = pathKey(parentFsPath);
    let child = pathKey(childFsPath);
    return child === parent || child.startsWith(parent + path.sep);
}
