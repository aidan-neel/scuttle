import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { buildWebInto, withPrivateTempDir } from "../../../scripts/desktop-payload.ts";
import { compileCli } from "./compile.ts";

const dist = join(import.meta.dirname, "..", "dist");

const TARGETS = ["darwin-arm64", "darwin-x64", "linux-arm64", "linux-x64", "windows-x64"] as const;

const readWebDistFlag = (): string | null => {
  const index = process.argv.indexOf("--web-dist");
  if (index === -1) return null;

  const value = process.argv[index + 1];
  if (value === undefined || value.startsWith("--")) {
    throw new Error("--web-dist needs a directory, e.g. --web-dist apps/web/dist");
  }

  const webDist = resolve(value);
  if (!existsSync(join(webDist, "index.html"))) {
    throw new Error(`--web-dist ${webDist} has no index.html. Run \`bun run build\` first.`);
  }

  return webDist;
};

const buildAll = async (webDist: string) => {
  if (!process.argv.includes("--all")) {
    await compileCli({ outfile: join(dist, "scuttle"), webDist });
    console.log(`built ${join(dist, "scuttle")}`);

    return;
  }

  const sums: string[] = [];

  for (const target of TARGETS) {
    const name = target === "windows-x64" ? `scuttle-cli-${target}.exe` : `scuttle-${target}`;
    const outfile = join(dist, name);

    await compileCli({ outfile, webDist, target: `bun-${target}` });
    sums.push(`${createHash("sha256").update(readFileSync(outfile)).digest("hex")}  ${name}`);
    console.log(`built ${name}`);
  }

  writeFileSync(join(dist, "SHA256SUMS"), `${sums.join("\n")}\n`);
};

const providedWebDist = readWebDistFlag();

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

if (providedWebDist !== null) {
  await buildAll(providedWebDist);
} else {
  await withPrivateTempDir("scuttle-cli-web-", async (webDist) => {
    await buildWebInto(webDist);
    await buildAll(webDist);
  });
}
