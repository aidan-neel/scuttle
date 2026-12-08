import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import {
  buildLocalServerEnv,
  spawnManagedScuttleServer,
} from "../apps/desktop/src/bun/serverProcess.ts";
import type { MacCheck as PackageCheck } from "./desktop-macos.ts";
import { withPrivateTempDir } from "./desktop-payload.ts";
import type { DesktopBundleLayout } from "./e2e/desktopBundle.ts";

export const readJson = (path: string): unknown => JSON.parse(NodeFS.readFileSync(path, "utf8"));

export const sha256 = (bytes: Uint8Array): string =>
  NodeCrypto.createHash("sha256").update(bytes).digest("hex");

export const findOne = (dir: string, suffix: string): string => {
  const matches = NodeFS.readdirSync(dir).filter((name) => name.endsWith(suffix));
  if (matches.length !== 1) {
    throw new Error(
      `Expected one *${suffix} in ${dir}, found ${matches.length}. Build the app first.`,
    );
  }
  return NodePath.join(dir, matches[0]!);
};

export const smokeBootServer = (layout: DesktopBundleLayout) =>
  withPrivateTempDir("scuttle-smoke-", async (dir): Promise<ReadonlyArray<PackageCheck>> => {
    const label = "bundled server boots with the bundled Bun";
    try {
      const server = await spawnManagedScuttleServer({
        cmd: [layout.bunRuntime, layout.serverScript],
        label: "bundled Scuttle server",
        cwd: dir,
        verifyHttpReady: true,
        env: buildLocalServerEnv({
          baseEnv: { ...process.env, HOME: dir, USERPROFILE: dir },
          dbPath: NodePath.join(dir, "scuttle.db"),
          preferredPort: 0,
          webDistDir: layout.webDistDir,
          skillsRoot: layout.skillsRoot,
        }),
      });
      try {
        const response = await fetch(server.url, { signal: AbortSignal.timeout(5_000) });
        const html = await response.text();
        return [
          { label, ok: true, detail: server.url },
          {
            label: "bundled server serves the app shell",
            ok: response.ok && html.includes('type="module"'),
            detail: `GET / -> ${response.status}`,
          },
        ];
      } finally {
        await server.stop();
      }
    } catch (error) {
      return [{ label, ok: false, detail: error instanceof Error ? error.message : String(error) }];
    }
  });
