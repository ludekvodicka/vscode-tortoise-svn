import { rmSync } from "node:fs";
import { build } from "esbuild";

rmSync("out", { recursive: true, force: true });

await build({
  entryPoints: ["src/extension.ts"],
  bundle: true,
  platform: "node",
  format: "cjs",
  external: ["vscode"],
  outfile: "out/extension.cjs",
  sourcemap: true
});
