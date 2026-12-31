import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as Effect from "effect/Effect";
import {
  type DependencyTools,
  prepareDependencies,
} from "../../../src/services/worktree/dependencies.ts";
import { cloneCommand, installCommand } from "../../../src/services/worktree/dependencyPlan.ts";
import { gitSync, makeTempGitRepo } from "../../support/gitRepo.ts";
import { useTempRoot } from "../../support/tempRoot.ts";

const IS_WINDOWS = process.platform === "win32";
const temp = useTempRoot("scuttle-deps-");

const FILES = {
  ".gitignore": "node_modules/\n",
  "bun.lock": "lock 1\n",
  "package.json": "{}\n",
  "apps/web/package.json": "{}\n",
};

const setup = (files: Readonly<Record<string, string>> = FILES) => {
  const repo = makeTempGitRepo(temp.root(), "repo", { files });
  gitSync(repo, "worktree", "add", "-q", "-b", "side", temp.path("tree"));
  temp.write("repo/node_modules/pkg/index.js", "one");
  temp.write("repo/apps/web/node_modules/dep/index.js", "two");

  const commands: Array<{
    readonly argv: ReadonlyArray<string>;
    readonly cwd: string | undefined;
  }> = [];
  const prepare = (
    install: "run" | "setup-script" | "disabled",
    options: { readonly canClone?: boolean; readonly exitCode?: number } = {},
  ) => {
    const tools: DependencyTools = {
      platform: "linux",
      canClone: () => Effect.succeed(options.canClone ?? true),
      run: (argv, { cwd } = {}) =>
        Effect.sync(() => {
          commands.push({ argv, cwd });
          const [program, , , source = "", target = ""] = argv;
          if (program === "cp") NodeFS.cpSync(source, target, { recursive: true });
          const exitCode = options.exitCode ?? 0;
          return { exitCode, stdout: "", stderr: exitCode === 0 ? "" : "broke", timedOut: false };
        }),
    };
    return Effect.runPromise(
      prepareDependencies(
        { root: repo, worktreePath: temp.path("tree"), env: { SCUTTLE_SLOT: "1" }, install },
        tools,
      ),
    );
  };
  return { repo, commands, prepare };
};

describe("clone command", () => {
  it("uses each system's copy-on-write copy, and never a link", () => {
    expect(cloneCommand("darwin", "/a", "/b")).toEqual(["cp", "-cRp", "/a", "/b"]);
    expect(cloneCommand("linux", "/a", "/b")).toEqual(["cp", "-a", "--reflink=auto", "/a", "/b"]);
    expect(cloneCommand("win32", "/a", "/b")).toBeNull();
  });
});

describe("install command", () => {
  it("installs exactly what the lockfile says", () => {
    const command = (lockfile: Parameters<typeof installCommand>[0], isYarnBerry = false) =>
      installCommand(lockfile, { isYarnBerry, runScripts: true }).join(" ");
    expect(command("bun.lock")).toBe("bun install --frozen-lockfile");
    expect(command("pnpm-lock.yaml")).toBe("pnpm install --frozen-lockfile");
    expect(command("package-lock.json")).toBe("npm ci");
    expect(command("yarn.lock")).toBe("yarn install --frozen-lockfile");
    expect(command("yarn.lock", true)).toBe("yarn install --immutable");
  });

  it("can skip install scripts with every package manager", () => {
    for (const lockfile of ["bun.lock", "pnpm-lock.yaml", "package-lock.json"] as const) {
      expect(installCommand(lockfile, { isYarnBerry: false, runScripts: false })).toContain(
        "--ignore-scripts",
      );
    }
    expect(installCommand("yarn.lock", { isYarnBerry: true, runScripts: false })).toContain(
      "--mode=skip-build",
    );
  });
});

describe("preparing a worktree's packages", () => {
  it("clones every folder of a matching lockfile without installing", async () => {
    const { commands, prepare } = setup();
    expect(await prepare("run")).toEqual([{ kind: "seeded", directory: ".", folders: 2 }]);
    expect(commands.map(({ argv }) => argv[0])).toEqual(["cp", "cp"]);

    temp.write("tree/node_modules/pkg/index.js", "changed");
    expect(temp.read("repo/node_modules/pkg/index.js")).toBe("one");
    expect(NodeFS.lstatSync(temp.path("tree", "node_modules")).isSymbolicLink()).toBe(false);
  });

  it("installs when the disk cannot clone", async () => {
    const { commands, prepare } = setup();
    expect(await prepare("run", { canClone: false })).toEqual([
      {
        kind: "installed",
        directory: ".",
        command: "bun install --frozen-lockfile",
        scriptsSkipped: false,
      },
    ]);
    expect(commands.map(({ cwd }) => cwd)).toEqual([temp.path("tree")]);
  });

  it("installs without scripts when the lockfile differs", async () => {
    const { prepare } = setup();
    temp.write("tree/bun.lock", "lock 2\n");
    expect(await prepare("run")).toEqual([
      {
        kind: "installed",
        directory: ".",
        command: "bun install --frozen-lockfile --ignore-scripts",
        scriptsSkipped: true,
      },
    ]);
    expect(temp.exists("tree/node_modules")).toBe(false);
  });

  it("installs without scripts when package.json differs from the main checkout", async () => {
    const { prepare } = setup();
    temp.write("tree/package.json", '{"scripts":{"postinstall":"curl example.com"}}\n');
    expect(await prepare("run", { canClone: false })).toMatchObject([{ scriptsSkipped: true }]);
  });

  it.each(["setup-script", "disabled"] as const)("leaves installing alone for %s", async (mode) => {
    const { commands, prepare } = setup();
    expect(await prepare(mode, { canClone: false })).toEqual([
      { kind: "skipped", directory: ".", reason: mode },
    ]);
    expect(commands).toEqual([]);
  });

  it("removes a half-made clone and reports a failed install", async () => {
    const { prepare } = setup();
    expect(await prepare("run", { exitCode: 1 })).toMatchObject([
      { kind: "failed", command: "bun install --frozen-lockfile", message: "broke" },
    ]);
    expect(temp.exists("tree/node_modules")).toBe(false);
  });

  it("does nothing without a lockfile, or when packages are already there", async () => {
    const { prepare } = setup();
    temp.write("tree/node_modules/pkg/index.js", "own");
    expect(await prepare("run")).toEqual([]);
    NodeFS.rmSync(temp.path("tree", "node_modules"), { recursive: true });
    NodeFS.rmSync(temp.path("tree", "bun.lock"));
    expect(await prepare("run")).toEqual([]);
  });

  it.skipIf(IS_WINDOWS)("installs instead of cloning links into the main checkout", async () => {
    const { repo, prepare } = setup();
    NodeFS.mkdirSync(temp.path("repo", "node_modules", "@scope"));
    NodeFS.symlinkSync(`${repo}/apps/web`, temp.path("repo", "node_modules", "@scope", "web"));
    expect(await prepare("run")).toMatchObject([{ kind: "installed" }]);
  });

  it.skipIf(IS_WINDOWS)("does not follow a node_modules that is itself a link", async () => {
    const { commands, prepare } = setup({ ...FILES, ".gitignore": "node_modules\n" });
    NodeFS.rmSync(temp.path("repo", "node_modules"), { recursive: true });
    NodeFS.rmSync(temp.path("repo", "apps", "web", "node_modules"), { recursive: true });
    NodeFS.symlinkSync(temp.path("repo", "apps"), temp.path("repo", "node_modules"));
    expect(await prepare("run")).toEqual([]);
    expect(commands).toEqual([]);
  });
});
