import desktopPackage from "../apps/desktop/package.json" with { type: "json" };
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { log, REPO_ROOT, runChecked } from "./compile-desktop-shared.ts";

export type RunCommand = (
  cmd: readonly string[],
  options: { readonly cwd: string },
) => Promise<void>;

const WEB_DIR = NodePath.join(REPO_ROOT, "apps/web");

export const withPrivateTempDir = async <T>(
  prefix: string,
  use: (dir: string) => Promise<T>,
): Promise<T> => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix));
  try {
    return await use(dir);
  } finally {
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
};

// apps/web/dist is shared: `bun run preview` and other builds empty it at any time,
// so a desktop compile that reads it can lose files halfway through the copy.
export const buildWebInto = async (outDir: string, run: RunCommand = runChecked): Promise<void> => {
  log("Building @scuttle/web for desktop...");
  await run(["bun", "run", "build", "--outDir", outDir, "--emptyOutDir"], { cwd: WEB_DIR });
  if (!NodeFS.existsSync(NodePath.join(outDir, "index.html"))) {
    throw new Error(`Vite finished without writing ${NodePath.join(outDir, "index.html")}.`);
  }
};

export const stageDesktopWebDist = (stageWebDist: string, run: RunCommand = runChecked) =>
  withPrivateTempDir("scuttle-desktop-web-", async (webDist) => {
    await buildWebInto(webDist, run);
    NodeFS.rmSync(stageWebDist, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
    NodeFS.cpSync(webDist, stageWebDist, { recursive: true });
  });

const bundleServerEntry = (entry: string, outfile: string, run: RunCommand) =>
  run(
    [
      "bun",
      "build",
      `apps/server/src/${entry}`,
      "--target=bun",
      "--format=esm",
      `--outfile=${outfile}`,
    ],
    { cwd: REPO_ROOT },
  );

const recreateDir = (dir: string) => {
  NodeFS.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
  NodeFS.mkdirSync(dir, { recursive: true });
};

export const bundleEmbeddedServer = async (
  outDir: string,
  run: RunCommand = runChecked,
): Promise<void> => {
  log("Bundling @scuttle/server for desktop...");
  recreateDir(outDir);
  await bundleServerEntry("server.ts", NodePath.join(outDir, "server.mjs"), run);
  NodeFS.writeFileSync(
    NodePath.join(outDir, "package.json"),
    JSON.stringify(
      {
        name: "@scuttle/server",
        version: desktopPackage.version,
        type: "module",
        exports: { "./server": "./server.mjs" },
      },
      null,
      2,
    ),
  );
};

export const bundleServerEntrypoint = async (
  outDir: string,
  run: RunCommand = runChecked,
): Promise<void> => {
  log("Bundling @scuttle/server entrypoint and MCP bridge...");
  recreateDir(outDir);
  await bundleServerEntry("main.ts", NodePath.join(outDir, "server.mjs"), run);
  await bundleServerEntry("mcp/stdioBridge.ts", NodePath.join(outDir, "stdioBridge.mjs"), run);
};
