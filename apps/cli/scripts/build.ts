import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import pkg from "../package.json" with { type: "json" };

const root = join(import.meta.dirname, "..");
const dist = join(root, "dist");
const { version } = pkg;

const TARGETS = ["darwin-arm64", "darwin-x64", "linux-arm64", "linux-x64"] as const;

async function compile(target: string | null, outfile: string): Promise<void> {
  const result = await Bun.build({
    entrypoints: [join(root, "src/main.ts")],
    minify: true,
    define: { __SCUTTLE_VERSION__: JSON.stringify(version) },
    compile:
      target === null
        ? { outfile }
        : { target: `bun-${target}` as Bun.Build.CompileTarget, outfile },
  });

  if (!result.success) {
    for (const log of result.logs) console.error(log);

    throw new Error(`compiling ${outfile} failed`);
  }
}

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

if (process.argv.includes("--all")) {
  const sums: string[] = [];

  for (const target of TARGETS) {
    const outfile = join(dist, `scuttle-${target}`);

    await compile(target, outfile);
    sums.push(
      `${createHash("sha256").update(readFileSync(outfile)).digest("hex")}  scuttle-${target}`,
    );
    console.log(`built scuttle-${target}`);
  }

  writeFileSync(join(dist, "SHA256SUMS"), `${sums.join("\n")}\n`);
} else {
  await compile(null, join(dist, "scuttle"));
  console.log(`built ${join(dist, "scuttle")}`);
}
