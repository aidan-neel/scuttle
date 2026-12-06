import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import pkg from "../package.json" with { type: "json" };

test("the compiled binary prints help and the package version", async () => {
  const dir = mkdtempSync(join(tmpdir(), "scuttle-binary-test-"));
  const outfile = join(dir, "scuttle");
  const built = await Bun.build({
    entrypoints: [join(import.meta.dirname, "..", "src", "main.ts")],
    minify: true,
    define: { __SCUTTLE_VERSION__: JSON.stringify(pkg.version) },
    compile: { outfile },
  });

  expect(built.success).toBe(true);

  const help = Bun.spawnSync([outfile, "--help"]);
  const version = Bun.spawnSync([outfile, "--version"]);

  expect(help.exitCode).toBe(0);
  expect(help.stdout.toString()).toContain("pair");
  expect(version.stdout.toString().trim()).toBe(pkg.version);
}, 60_000);
