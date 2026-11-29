import { rmSync } from "node:fs";

rmSync("out", { recursive: true, force: true });

const result = await Bun.build({
  entrypoints: ["src/extension.ts"],
  outdir: "out",
  naming: "extension.cjs",
  target: "node",
  format: "cjs",
  external: ["vscode"],
  sourcemap: "linked"
});

if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}
