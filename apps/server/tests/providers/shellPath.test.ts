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
  withToolPath,
} from "../../src/providers/shellPath.ts";
import { removeDir } from "../support/removeDir.ts";
import { IS_WINDOWS } from "../support/platform.ts";

const STRIPPED_PATH = "/usr/bin:/bin";
const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    removeDir(tempDirs.pop()!);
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

// Unix tool folders hold extensionless scripts, login shells are Unix programs, and PATH there is
// split on ":", which a Windows drive letter contains.
const describeUnix = describe.skipIf(IS_WINDOWS);

describeUnix("resolveExecutable with a stripped GUI PATH", () => {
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

    expect(env.PATH).toBe(`${NodePath.dirname(claude)}:${STRIPPED_PATH}`);
    expect(findClaude(root, env)).toBe(claude);
  });

  it("lets login-shell user paths beat an older binary already in system PATH", async () => {
    const root = makeRoot();
    const systemBin = NodePath.join(root, "sysbin");
    const userBin = NodePath.join(root, "nvm", "bin");
    writeScript(NodePath.join(systemBin, "claude"), "#!/bin/sh\n");
    const userClaude = writeScript(NodePath.join(userBin, "claude"), "#!/bin/sh\n");
    const shell = writeScript(
      NodePath.join(root, "shell"),
      `#!/bin/sh\nPATH="${userBin}:$PATH"\neval "$2"\n`,
    );
    const env = { PATH: systemBin, SHELL: shell, HOME: root, WSL_DISTRO_NAME: "Ubuntu" };

    await hydrateEnvPath(env, { platform: "linux", systemRoot: root, fallbackShells: [] });

    expect(findClaude(root, env)).toBe(userClaude);
  });
});

describe("login-shell PATH probe", () => {
  it("reads only the marked segment out of noisy shell output", () => {
    const output =
      "motd: /not/this\n__SCUTTLE_PATH__/a/bin:relative:/b/bin__SCUTTLE_PATH__\nbye /nor/this";

    expect(parseShellPath(output)).toBe("/a/bin:/b/bin");
    expect(parseShellPath("motd without markers")).toBe(undefined);
  });

  // Login shells are Unix programs.
  it.skipIf(IS_WINDOWS)("gives up on a hanging shell and falls back to the next one", async () => {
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

describeUnix("interactive login-shell hydration", () => {
  const recordingShell = (path: string, log: string, body: string): string =>
    writeScript(path, `#!/bin/sh\necho "$0 $1" >> "${log}"\n${body}\n`);

  const hydrateWithBunOnPath = async (extra: Record<string, string>) => {
    const root = makeRoot();
    const shell = recordingShell(
      NodePath.join(root, "shell"),
      NodePath.join(root, "log"),
      '[ "$1" = "-ilc" ] || exit 1\nPATH="/from/login:$PATH"\neval "$2"',
    );
    const env: Record<string, string> = {
      PATH: `${root}/.bun/bin:${STRIPPED_PATH}`,
      SHELL: shell,
      HOME: root,
      ...extra,
    };

    await hydrateEnvPath(env, { platform: "linux", systemRoot: root, fallbackShells: [] });

    return env.PATH?.split(":");
  };

  it.each<Record<string, string>>([
    { SCUTTLE_HYDRATE_SHELL_PATH: "1" },
    { WSL_DISTRO_NAME: "Ubuntu" },
    { WSL_INTEROP: "/run/WSL/1_interop" },
  ])("runs when %o is set although PATH has a user directory", async (extra) => {
    expect(await hydrateWithBunOnPath(extra)).toContain("/from/login");
  });

  it("does not run again in a process that inherited a hydrated PATH", async () => {
    const path = await hydrateWithBunOnPath({
      WSL_DISTRO_NAME: "Ubuntu",
      SCUTTLE_PATH_HYDRATED: "1",
    });

    expect(path).not.toContain("/from/login");
  });

  it("tries each shell interactively first and never repeats an attempt", async () => {
    const root = makeRoot();
    const log = NodePath.join(root, "log");
    const user = recordingShell(NodePath.join(root, "user"), log, "exit 1");
    const other = recordingShell(NodePath.join(root, "other"), log, "exit 1");

    await readLoginShellPath({ SHELL: user }, { fallbackShells: [other, user] });

    const attempts = NodeFS.readFileSync(log, "utf8").trim().split("\n");

    expect(attempts).toEqual([`${user} -ilc`, `${other} -ilc`, `${other} -lc`, `${user} -lc`]);
  });
});

describeUnix("version-manager and user tool directories", () => {
  const nvmBin = (root: string, version: string) =>
    NodePath.join(root, ".nvm", "versions", "node", version, "bin");

  it("finds a CLI that only an older nvm version has", () => {
    const root = makeRoot();
    NodeFS.mkdirSync(nvmBin(root, "v22.12.0"), { recursive: true });
    const claude = writeScript(NodePath.join(nvmBin(root, "v18.20.4"), "claude"), "#!/bin/sh\n");

    expect(findClaude(root)).toBe(claude);
  });

  it.each([
    "bin",
    ".antigravity/bin",
    ".antigravity/antigravity/bin",
    ".fnm/node-versions/v22.12.0/installation/bin",
    ".local/share/fnm/node-versions/v20.18.0/installation/bin",
    "home/linuxbrew/.linuxbrew/bin",
  ])("finds claude in %s", (dir) => {
    const root = makeRoot();
    const claude = writeScript(NodePath.join(root, dir, "claude"), "#!/bin/sh\n");

    expect(findClaude(root)).toBe(claude);
  });

  it("prefers the newest fnm version across both fnm roots", () => {
    const root = makeRoot();
    const install = "node-versions/%/installation/bin/claude";
    writeScript(NodePath.join(root, ".fnm", install.replace("%", "v9.11.2")), "#!/bin/sh\n");
    const newest = writeScript(
      NodePath.join(root, ".local/share/fnm", install.replace("%", "v22.12.0")),
      "#!/bin/sh\n",
    );

    expect(findClaude(root)).toBe(newest);
  });
});

describe("tool PATH inside WSL", () => {
  it("searches Linux directories before Windows interop ones, keeping each group's order", () => {
    const root = makeRoot();
    const localBin = NodePath.join(root, ".local", "bin");
    NodeFS.mkdirSync(localBin, { recursive: true });

    const path = toolPath(
      {
        PATH: "/mnt/c/Users/me/npm:/usr/bin:/mnt/d/tools:/mnt/data/bin:/bin",
        WSL_DISTRO_NAME: "Ubuntu",
      },
      { platform: "linux", userHome: root, systemRoot: root },
    );

    expect(path).toBe(`/usr/bin:/mnt/data/bin:/bin:${localBin}:/mnt/c/Users/me/npm:/mnt/d/tools`);
  });

  it("leaves /mnt entries in place outside WSL", () => {
    const root = makeRoot();
    const path = "/mnt/c/tools:/usr/bin";

    expect(toolPath({ PATH: path }, { platform: "linux", userHome: root, systemRoot: root })).toBe(
      path,
    );
  });
});

// Only Windows resolves the .cmd; elsewhere the lookup is checked with the plain name.
const WINDOWS_CLAUDE = IS_WINDOWS ? "claude.cmd" : "claude";

describe("tool PATH on native Windows", () => {
  it.each([
    ["APPDATA", "npm"],
    ["LOCALAPPDATA", "pnpm"],
    ["USERPROFILE", ".local/bin"],
    ["USERPROFILE", ".bun/bin"],
    ["USERPROFILE", ".cargo/bin"],
    ["USERPROFILE", ".opencode/bin"],
    ["USERPROFILE", ".volta/bin"],
    ["USERPROFILE", "scoop/shims"],
  ])("finds claude under %s in %s", (variable, dir) => {
    const root = makeRoot();
    const claude = writeScript(NodePath.join(root, dir, WINDOWS_CLAUDE), "#!/bin/sh\n");

    const found = resolveExecutable("", "claude", {
      platform: "win32",
      env: { [variable]: root },
    });

    expect(found).toBe(claude);
  });

  it("appends existing directories with ; and keeps the inherited Path spelling", () => {
    const root = makeRoot();
    const npm = NodePath.join(root, "npm");
    NodeFS.mkdirSync(npm);

    const env = withToolPath(
      { Path: "C:\\Windows;C:\\Git", AppData: root, LOCALAPPDATA: root },
      { platform: "win32" },
    );

    expect(env.Path).toBe(`C:\\Windows;C:\\Git;${npm}`);
    expect(Object.keys(env)).not.toContain("PATH");
  });

  it("folds a PATH override into the inherited Path and searches it first", () => {
    const env = withToolPath({ Path: "C:\\Windows", PATH: "C:\\Custom" }, { platform: "win32" });

    expect(env).toEqual({ Path: "C:\\Custom;C:\\Windows" });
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

  // Windows does not read shebang lines.
  it.skipIf(IS_WINDOWS)(
    "runs an env-shebang CLI whose interpreter is outside the stripped PATH",
    async () => {
      const root = makeRoot();
      const bin = NodePath.join(root, ".nvm", "versions", "node", "v22.12.0", "bin");
      writeScript(NodePath.join(bin, "scuttle-fake-node"), "#!/bin/sh\necho 2.1.0\n");
      const claude = writeScript(
        NodePath.join(bin, "claude"),
        "#!/usr/bin/env scuttle-fake-node\n",
      );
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
    },
  );
});
