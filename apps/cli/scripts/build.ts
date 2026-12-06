import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { buildWebInto, withPrivateTempDir } from "../../../scripts/desktop-payload.ts";
import { compileCli } from "./compile.ts";

const dist = join(import.meta.dirname, "..", "dist");

const TARGETS = ["darwin-arm64", "darwin-x64", "linux-arm64", "linux-x64"] as const;

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

await withPrivateTempDir("scuttle-cli-web-", async (webDist) => {
  await buildWebInto(webDist);

  if (!process.argv.includes("--all")) {
    await compileCli({ outfile: join(dist, "scuttle"), webDist });
    console.log(`built ${join(dist, "scuttle")}`);

    return;
  }

  const sums: string[] = [];

  for (const target of TARGETS) {
    const outfile = join(dist, `scuttle-${target}`);

    await compileCli({ outfile, webDist, target: `bun-${target}` });
    sums.push(
      `${createHash("sha256").update(readFileSync(outfile)).digest("hex")}  scuttle-${target}`,
    );
    console.log(`built scuttle-${target}`);
  }

  writeFileSync(join(dist, "SHA256SUMS"), `${sums.join("\n")}\n`);
});
