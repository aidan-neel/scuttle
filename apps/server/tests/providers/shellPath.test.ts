import { afterEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { ProviderId } from "@scuttle/shared/ids";
import { buildProviderRuntime, runCliProbe } from "../../src/providers/adapterSupport.ts";
import { resolveExecutable } from "../../src/providers/catalog.ts";
import {
  hydrateEnvPath,
  parseShellPath,
  readLoginShellPath,
  toolPath,
} from "../../src/providers/shellPath.ts";

const STRIPPED_PATH = "/usr/bin:/bin";
const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    NodeFS.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

const makeRoot = (): string => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-shell-path-"));
  tempDirs.push(dir);

  return dir;
};

const writeScript = (path: string, body: string, mode = 0o755): string => {
  NodeFS.mkdirSync(NodePath.dirname(path), { recursive: true });
  NodeFS.writeFileSync(path, body, { mode });

  return path;
};

const findClaude = (root: string, env: Record<string, string> = { PATH: STRIPPED_PATH }) =>
  resolveExecutable("", "claude", { env, userHome: root, systemRoot: root });

describe("resolveExecutable with a stripped GUI PATH", () => {
  it.each(["opt/homebrew/bin", ".claude/local", ".nvm/versions/node/v22.12.0/bin", "Library/pnpm"])(
    "finds claude in %s",
    (dir) => {
      const root = makeRoot();
      const claude = writeScript(NodePath.join(root, dir, "claude"), "#!/bin/sh\n");

      expect(findClaude(root)).toBe(claude);
    },
  );

  it("picks the newest nvm version by number, not by name", () => {
    const root = makeRoot();
    const versions = NodePath.join(root, ".nvm", "versions", "node");
    writeScript(NodePath.join(versions, "v9.11.2", "bin", "claude"), "#!/bin/sh\n");
    const newest = writeScript(NodePath.join(versions, "v22.12.0", "bin", "claude"), "#!/bin/sh\n");

    expect(findClaude(root)).toBe(newest);
  });

  it("skips directories and non-executable files named like the binary", () => {
    const root = makeRoot();
    NodeFS.mkdirSync(NodePath.join(root, ".local", "bin", "claude"), { recursive: true });
    writeScript(NodePath.join(root, ".bun", "bin", "claude"), "#!/bin/sh\n", 0o644);
    const claude = writeScript(NodePath.join(root, "usr/local/bin/claude"), "#!/bin/sh\n");

    expect(findClaude(root)).toBe(claude);
    expect(resolveExecutable(NodePath.join(root, ".bun", "bin", "claude"), "claude")).toBe(
      undefined,
    );
  });

  it("finds claude through the hydrated login-shell PATH", async () => {
    const root = makeRoot();
    const claude = writeScript(NodePath.join(root, "custom", "claude"), "#!/bin/sh\n");
    const shell = writeScript(
      NodePath.join(root, "shell"),
      `#!/bin/sh\necho "Welcome back!"\nPATH="${NodePath.dirname(claude)}:$PATH"\neval "$2"\necho bye\n`,
    );
    const env = { PATH: STRIPPED_PATH, SHELL: shell, HOME: root };

    await hydrateEnvPath(env, { platform: "darwin", systemRoot: root, fallbackShells: [] });

    expect(env.PATH).toBe(`${STRIPPED_PATH}:${NodePath.dirname(claude)}`);
    expect(findClaude(root, env)).toBe(claude);
  });
});

describe("login-shell PATH probe", () => {
  it("reads only the marked segment out of noisy shell output", () => {
    const output =
      "motd: /not/this\n__SCUTTLE_PATH__/a/bin:relative:/b/bin__SCUTTLE_PATH__\nbye /nor/this";

    expect(parseShellPath(output)).toBe("/a/bin:/b/bin");
    expect(parseShellPath("motd without markers")).toBe(undefined);
  });

  it("gives up on a hanging shell and falls back to the next one", async () => {
    const root = makeRoot();
    const hanging = writeScript(NodePath.join(root, "hanging"), "#!/bin/sh\nsleep 30\n");
    const working = writeScript(
      NodePath.join(root, "working"),
      `#!/bin/sh\nPATH=/from/fallback\neval "$2"\n`,
    );
    const started = performance.now();

    const path = await readLoginShellPath(
      { SHELL: hanging },
      { timeoutMs: 200, fallbackShells: [working] },
    );

    expect(path).toBe("/from/fallback");
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it("returns when a background job keeps the shell's output open", async () => {
    const root = makeRoot();
    const shell = writeScript(NodePath.join(root, "shell"), "#!/bin/sh\nsleep 30 &\n");
    const started = performance.now();

    const path = await readLoginShellPath({ SHELL: shell }, { timeoutMs: 200, fallbackShells: [] });

    expect(path).toBe(undefined);
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it("does not start a shell on Linux when PATH already has user directories", async () => {
    const root = makeRoot();
    const ran = NodePath.join(root, "ran");
    const shell = writeScript(NodePath.join(root, "shell"), `#!/bin/sh\n: > "${ran}"\n`);
    const env = { PATH: `${root}/bin:${STRIPPED_PATH}`, SHELL: shell, HOME: root };

    await hydrateEnvPath(env, { platform: "linux", systemRoot: root, fallbackShells: [] });

    expect(NodeFS.existsSync(ran)).toBe(false);
  });
});

describe("tool PATH in spawned provider processes", () => {
  it("keeps the current entries first and adds each directory once", () => {
    const root = makeRoot();
    const localBin = NodePath.join(root, ".local", "bin");
    NodeFS.mkdirSync(localBin, { recursive: true });

    const path = toolPath(
      { PATH: `${STRIPPED_PATH}:${localBin}` },
      { userHome: root, systemRoot: root },
    );

    expect(path).toBe(`${STRIPPED_PATH}:${localBin}`);
  });

  it("runs an env-shebang CLI whose interpreter is outside the stripped PATH", async () => {
    const root = makeRoot();
    const bin = NodePath.join(root, ".nvm", "versions", "node", "v22.12.0", "bin");
    writeScript(NodePath.join(bin, "scuttle-fake-node"), "#!/bin/sh\necho 2.1.0\n");
    const claude = writeScript(NodePath.join(bin, "claude"), "#!/usr/bin/env scuttle-fake-node\n");
    const { env } = buildProviderRuntime(
      "claude",
      {
        id: ProviderId.make("claude"),
        kind: "claude",
        name: "Claude Code",
        enabled: true,
        binaryPath: "",
        launchArgs: "",
        env: { HOME: root, PATH: STRIPPED_PATH },
      },
      NodePath.join(root, "data"),
    );

    const result = await runCliProbe(claude, ["--version"], env);

    expect(result).toEqual({ ok: true, stdout: "2.1.0", stderr: "" });
  });
});
