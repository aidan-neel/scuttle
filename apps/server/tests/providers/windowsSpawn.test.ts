import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { resolveSpawnTarget } from "../../src/providers/windowsSpawn.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const temp = useTempDirs();

// Byte-for-byte what npm's cmd-shim writes for a global package's `.cmd` launcher.
const NPM_CMD_SHIM = `@ECHO off
GOTO start
:find_dp0
SET dp0=%~dp0
EXIT /b
:start
SETLOCAL
CALL :find_dp0

IF EXIST "%dp0%\\node.exe" (
  SET "_prog=%dp0%\\node.exe"
) ELSE (
  SET "_prog=node"
  SET PATHEXT=%PATHEXT:;.JS;=;%
)

endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\muse\\bin\\muse.js" %*
`;

// The same tool's launcher for a package whose bin is a native program, as Claude Code's is.
const NPM_NATIVE_SHIM = `@ECHO off
GOTO start
:find_dp0
SET dp0=%~dp0
EXIT /b
:start
SETLOCAL
CALL :find_dp0
"%dp0%\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe"   %*
`;

const MUSE_ARGS = ["serve", "-c", 'reasoning_effort="high"'];

const writeNpmShim = (root: string, options: { readonly withBundledNode?: boolean } = {}) => {
  const bin = NodePath.join(root, "node_modules", "muse", "bin");
  NodeFS.mkdirSync(bin, { recursive: true });
  NodeFS.writeFileSync(NodePath.join(bin, "muse.js"), "console.log(1);\n");
  if (options.withBundledNode) NodeFS.writeFileSync(NodePath.join(root, "node.exe"), "");

  const shim = NodePath.join(root, "muse.cmd");
  NodeFS.writeFileSync(shim, NPM_CMD_SHIM);
  return shim;
};

describe("Windows launcher spawning", () => {
  it("runs an npm shim's script with the node beside it", () => {
    const root = temp.make("scuttle-npm-shim-");
    const shim = writeNpmShim(root, { withBundledNode: true });

    const target = resolveSpawnTarget(shim, MUSE_ARGS, "win32");

    expect(target.command).toBe(NodePath.join(root, "node.exe"));
    expect(target.args).toEqual([
      NodePath.join(root, "node_modules", "muse", "bin", "muse.js"),
      ...MUSE_ARGS,
    ]);
  });

  it("runs the native program an npm shim wraps", () => {
    const root = temp.make("scuttle-npm-native-shim-");
    const bin = NodePath.join(root, "node_modules", "@anthropic-ai", "claude-code", "bin");
    NodeFS.mkdirSync(bin, { recursive: true });
    NodeFS.writeFileSync(NodePath.join(bin, "claude.exe"), "");
    const shim = NodePath.join(root, "claude.cmd");
    NodeFS.writeFileSync(shim, NPM_NATIVE_SHIM);

    expect(resolveSpawnTarget(shim, ["--print"], "win32")).toEqual({
      command: NodePath.join(bin, "claude.exe"),
      args: ["--print"],
    });
  });

  it("falls back to node on PATH when the shim has no node beside it", () => {
    const root = temp.make("scuttle-npm-shim-path-");
    const shim = writeNpmShim(root);

    const target = resolveSpawnTarget(shim, MUSE_ARGS, "win32");

    expect(target.command).toBe("node");
    expect(target.args.at(0)).toBe(NodePath.join(root, "node_modules", "muse", "bin", "muse.js"));
  });

  it("never leaves a batch launcher in the spawn command", () => {
    const root = temp.make("scuttle-npm-shim-no-batch-");
    const shim = writeNpmShim(root);

    const target = resolveSpawnTarget(shim, MUSE_ARGS, "win32");

    expect(target.command).not.toMatch(/\.(?:cmd|bat)$/i);
    expect([target.command, ...target.args].join(" ")).not.toContain(".cmd");
  });

  it("leaves a cmd file that is not an npm shim alone", () => {
    const root = temp.make("scuttle-custom-cmd-");
    const shim = NodePath.join(root, "muse.cmd");
    NodeFS.writeFileSync(shim, '@echo off\r\n"%~dp0\\muse.exe" %*\r\n');

    expect(resolveSpawnTarget(shim, MUSE_ARGS, "win32")).toEqual({
      command: shim,
      args: MUSE_ARGS,
    });
  });

  it("leaves a shim alone when its script is missing", () => {
    const root = temp.make("scuttle-shim-missing-script-");
    const shim = NodePath.join(root, "muse.cmd");
    NodeFS.writeFileSync(shim, NPM_CMD_SHIM);

    expect(resolveSpawnTarget(shim, MUSE_ARGS, "win32")).toEqual({
      command: shim,
      args: MUSE_ARGS,
    });
  });

  it("leaves a shim alone when the launcher cannot be read", () => {
    const missing = NodePath.join(temp.make("scuttle-shim-missing-"), "muse.cmd");

    expect(resolveSpawnTarget(missing, MUSE_ARGS, "win32")).toEqual({
      command: missing,
      args: MUSE_ARGS,
    });
  });

  it("spawns the same command unchanged on every other platform", () => {
    const root = temp.make("scuttle-shim-linux-");
    const shim = writeNpmShim(root);

    expect(resolveSpawnTarget(shim, MUSE_ARGS, "linux")).toEqual({
      command: shim,
      args: MUSE_ARGS,
    });
    expect(resolveSpawnTarget("/usr/local/bin/muse", MUSE_ARGS)).toEqual({
      command: "/usr/local/bin/muse",
      args: MUSE_ARGS,
    });
  });
});
