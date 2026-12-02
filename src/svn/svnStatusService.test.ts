import * as path from "path";
import { describe, expect, it, vi } from "vitest";

vi.mock("vscode", () => ({
  EventEmitter: class
  {
    event = () => ({ dispose: () => undefined });
    fire = () => undefined;
    dispose = () => undefined;
  }
}));

import { SvnCli } from "./svnCli";
import { SvnStatusService } from "./svnStatusService";

describe("SvnStatusService.parseEntries", () =>
{
  const root = path.resolve("Q:/sample/working-copy");

  it("maps standard svn status --xml entries, property changes, and externals", () =>
  {
    const logs: string[] = [];
    const service = new SvnStatusService(new SvnCli(() => undefined), message => logs.push(message));
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<status>
  <target path=".">
    <entry path="."><wc-status item="modified" props="none" revision="10"/></entry>
    <entry path="src/app.ts"><wc-status item="modified" props="none" revision="10"/></entry>
    <entry path="src/new.ts"><wc-status item="added" props="none" revision="-1"/></entry>
    <entry path="src/old.ts"><wc-status item="deleted" props="none" revision="10"/></entry>
    <entry path="src/lost.ts"><wc-status item="missing" props="none" revision="10"/></entry>
    <entry path="src/replaced.ts"><wc-status item="replaced" props="none" revision="10"/></entry>
    <entry path="src/conflict.ts"><wc-status item="conflicted" props="none" revision="10"/></entry>
    <entry path="scratch.txt"><wc-status item="unversioned" props="none"/></entry>
    <entry path="node_modules"><wc-status item="ignored" props="none"/></entry>
    <entry path="src/propsOnly.ts"><wc-status item="normal" props="modified" revision="10"/></entry>
    <entry path="shared"><wc-status item="external" props="none"/></entry>
    <entry path="src/weird.ts"><wc-status item="obstructed" props="none"/></entry>
  </target>
</status>`;

    const externals: string[] = [];
    const entries = service.parseEntries(xml, root, externals);

    expect(entries).toEqual([
      { fsPath: path.resolve(root, "src/app.ts"), kind: "modified" },
      { fsPath: path.resolve(root, "src/new.ts"), kind: "added" },
      { fsPath: path.resolve(root, "src/old.ts"), kind: "deleted" },
      { fsPath: path.resolve(root, "src/lost.ts"), kind: "missing" },
      { fsPath: path.resolve(root, "src/replaced.ts"), kind: "replaced" },
      { fsPath: path.resolve(root, "src/conflict.ts"), kind: "conflicted" },
      { fsPath: path.resolve(root, "scratch.txt"), kind: "unversioned" },
      { fsPath: path.resolve(root, "node_modules"), kind: "ignored" },
      { fsPath: path.resolve(root, "src/propsOnly.ts"), kind: "modified" }
    ]);
    expect(externals).toEqual([path.resolve(root, "shared")]);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain("obstructed");
  });

  it("handles a single target entry without array wrapping", () =>
  {
    const service = new SvnStatusService(new SvnCli(() => undefined), () => undefined);
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<status>
  <target path=".">
    <entry path="README.md"><wc-status item="modified" props="none" revision="5"/></entry>
  </target>
</status>`;

    const entries = service.parseEntries(xml, root, []);
    expect(entries).toEqual([{ fsPath: path.resolve(root, "README.md"), kind: "modified" }]);
  });
});
