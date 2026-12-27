import { describe, expect, it } from "bun:test";

import { buildPlan, parseCheckArgs, warningLines } from "../check.ts";

const STATIC = [
  "fmt:check",
  "lint",
  "check:file-length",
  "check:test-layout",
  "check:tauri-safety",
  "typecheck",
];

const names = (argv: ReadonlyArray<string>) =>
  buildPlan(parseCheckArgs(argv)).map((step) => step.name);

describe("parseCheckArgs", () => {
  it("defaults to the full run", () => {
    expect(parseCheckArgs([])).toEqual({
      fast: false,
      withBuilds: false,
      skipRust: false,
      skipTests: false,
    });
  });

  it("reads every supported flag", () => {
    expect(parseCheckArgs(["--fast", "--with-builds", "--skip-rust", "--skip-tests"])).toEqual({
      fast: true,
      withBuilds: true,
      skipRust: true,
      skipTests: true,
    });
  });

  it("rejects unknown flags with the supported list", () => {
    expect(() => parseCheckArgs(["--quick"])).toThrow(
      /Unknown argument "--quick"\. Supported: --fast/,
    );
  });
});

describe("buildPlan", () => {
  it("runs only the static checks and typecheck in fast mode", () => {
    const plan = buildPlan(parseCheckArgs(["--fast"]));

    expect(plan.map((step) => step.name)).toEqual(STATIC);
    expect(plan.every((step) => step.after === null)).toBe(true);
  });

  it("adds builds to fast mode with --with-builds", () => {
    expect(names(["--fast", "--with-builds"])).toEqual([
      ...STATIC,
      "build",
      "build:site",
      "cli:build",
    ]);
  });

  it("runs static checks, rust, builds, and tests in full mode", () => {
    expect(names([])).toEqual([
      ...STATIC,
      "rust:check",
      "build",
      "build:site",
      "cli:build",
      "test",
    ]);
  });

  it("uses WSL only for the unit suite when available on Windows", () => {
    const native = buildPlan(parseCheckArgs([]));
    const windows = buildPlan(parseCheckArgs([]), true);
    expect(windows).toEqual(
      native.map((step) =>
        step.name === "test" ? { ...step, command: ["bun", "scripts/test-wsl.ts"] } : step,
      ),
    );
    expect(buildPlan(parseCheckArgs(["--skip-tests"]), true)).not.toContainEqual(
      expect.objectContaining({ name: "test" }),
    );
  });

  it("drops rust and tests when skipped", () => {
    expect(names(["--skip-rust"])).not.toContain("rust:check");
    expect(names(["--skip-tests"])).not.toContain("test");
    expect(names(["--skip-rust", "--skip-tests"])).toEqual([
      ...STATIC,
      "build",
      "build:site",
      "cli:build",
    ]);
  });

  it("starts tests and Vite builds after typecheck, and the CLI build after the web build", () => {
    const after = Object.fromEntries(buildPlan(parseCheckArgs([])).map((s) => [s.name, s.after]));

    expect(after).toMatchObject({
      typecheck: null,
      "rust:check": null,
      test: "typecheck",
      build: "typecheck",
      "build:site": "typecheck",
      "cli:build": "build",
    });
  });

  it("builds the CLI from the existing web dist", () => {
    const cli = buildPlan(parseCheckArgs([])).find((step) => step.name === "cli:build");

    expect(cli?.command).toEqual([
      "bun",
      "run",
      "apps/cli/scripts/build.ts",
      "--web-dist",
      "apps/web/dist",
    ]);
  });

  it("lists every dependency before the step that waits on it", () => {
    for (const argv of [[], ["--fast", "--with-builds"], ["--skip-rust"]]) {
      const plan = buildPlan(parseCheckArgs(argv));
      const seen = new Set<string>();

      for (const step of plan) {
        if (step.after !== null) expect(seen.has(step.after)).toBe(true);

        seen.add(step.name);
      }
    }
  });
});

describe("warningLines", () => {
  it("keeps only the warnings of a passing step", () => {
    expect(
      warningLines("$ bun run x\r\nwarning: a.ts has 490 lines\r\nfile length ok\r\n"),
    ).toEqual(["warning: a.ts has 490 lines"]);
  });
});
