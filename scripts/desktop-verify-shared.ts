import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { readServerToken } from "../apps/server/src/auth/serverToken.ts";
import { log } from "./compile-desktop-shared.ts";
import type { MacCheck as PackageCheck } from "./desktop-macos.ts";
import { withPrivateTempDir } from "./desktop-payload.ts";
import type { DesktopBundleLayout } from "./e2e/desktopBundle.ts";

const READY_PREFIX = "SCUTTLE_SERVER_READY ";
const READY_TIMEOUT_MS = 60_000;

export const readJson = (path: string): unknown => JSON.parse(NodeFS.readFileSync(path, "utf8"));

export const findOne = (dir: string, pattern: RegExp): string => {
  const matches = NodeFS.existsSync(dir)
    ? NodeFS.readdirSync(dir).filter((name) => pattern.test(name))
    : [];
  if (matches.length !== 1) {
    throw new Error(
      `Expected one file matching ${pattern} in ${dir}, found ${matches.length}. Run \`bun run build:desktop\` first.`,
    );
  }
  return NodePath.join(dir, matches[0]!);
};

export const checkSignatureFile = (artifact: string, required: boolean): PackageCheck => {
  const signature = `${artifact}.sig`;
  const present = NodeFS.existsSync(signature) && NodeFS.statSync(signature).size > 0;
  return {
    label: `${NodePath.basename(artifact)} has an updater signature`,
    ok: present || !required,
    detail: present ? signature : required ? `missing ${signature}` : "not signed (local build)",
  };
};

export const parseReadyUrl = (line: string): string | null => {
  if (!line.startsWith(READY_PREFIX)) return null;
  const payload: unknown = JSON.parse(line.slice(READY_PREFIX.length));
  return typeof payload === "object" && payload !== null && "url" in payload
    ? typeof payload.url === "string"
      ? payload.url
      : null
    : null;
};

const readReadyUrl = async (stdout: ReadableStream<Uint8Array>): Promise<string> => {
  const decoder = new TextDecoder();
  let buffered = "";
  for await (const chunk of stdout) {
    buffered += decoder.decode(chunk, { stream: true });
    const lines = buffered.split("\n");
    buffered = lines.pop() ?? "";
    const url = lines.map(parseReadyUrl).find((value) => value !== null);
    if (url !== undefined && url !== null) return url;
  }
  throw new Error(`The server exited before printing ${READY_PREFIX.trim()}.`);
};

const waitForReadyUrl = async (stdout: ReadableStream<Uint8Array>): Promise<string> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`No ${READY_PREFIX.trim()} within ${READY_TIMEOUT_MS} ms.`)),
      READY_TIMEOUT_MS,
    );
  });
  try {
    return await Promise.race([readReadyUrl(stdout), timeout]);
  } finally {
    clearTimeout(timer);
  }
};

export const smokeBootServer = (layout: DesktopBundleLayout) =>
  withPrivateTempDir("scuttle-smoke-", async (dir): Promise<ReadonlyArray<PackageCheck>> => {
    const label = "bundled server boots with the scuttle-bun sidecar";
    const server = Bun.spawn([layout.bunRuntime, layout.serverScript], {
      cwd: dir,
      env: {
        ...process.env,
        HOME: dir,
        USERPROFILE: dir,
        SCUTTLE_HOST: "127.0.0.1",
        SCUTTLE_PORT: "0",
        SCUTTLE_DB_PATH: NodePath.join(dir, "scuttle.db"),
        SCUTTLE_DATA_DIR: dir,
        SCUTTLE_SEED_CWD_PROJECT: "0",
        SCUTTLE_TELEMETRY: "0",
        SCUTTLE_EXIT_ON_STDIN_EOF: "1",
        SCUTTLE_WEB_DIST_DIR: layout.webDistDir,
        SCUTTLE_ASTACK_DIR: layout.skillsRoot,
      },
      stdin: "pipe",
      stdout: "pipe",
      stderr: "inherit",
    });
    try {
      const url = await waitForReadyUrl(server.stdout);
      const response = await fetch(url, {
        headers: { Authorization: `Bearer ${readServerToken(dir)}` },
        signal: AbortSignal.timeout(5_000),
      });
      const html = await response.text();
      return [
        { label, ok: true, detail: url },
        {
          label: "bundled server serves the app shell",
          ok: response.ok && html.includes('type="module"'),
          detail: `GET / -> ${response.status}`,
        },
      ];
    } catch (error) {
      return [{ label, ok: false, detail: error instanceof Error ? error.message : String(error) }];
    } finally {
      server.kill();
      await server.exited;
    }
  });

export const reportChecks = (checks: ReadonlyArray<PackageCheck>, subject: string): number => {
  for (const check of checks) log(`${check.ok ? "✓" : "✗"} ${check.label} (${check.detail})`);
  const failed = checks.filter((check) => !check.ok);
  log(
    failed.length === 0
      ? `\nThe ${subject} is sound.`
      : `\n${failed.length} ${subject} checks failed.`,
  );
  return failed.length === 0 ? 0 : 1;
};
