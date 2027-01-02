import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Semver from "semver";
import { nightlyVersion, staleNightlyAssets } from "../../../scripts/release/nightly.ts";
import { releaseVersionProblems, setCargoLockVersion } from "../../../scripts/release/version.ts";
import { releaseVersionPaths, REPO_ROOT } from "../../../scripts/release/workspace.ts";

const DATE = new Date("2027-01-02T23:59:59.000Z");
const VERSION = "0.15.1-nightly.42.20270102";

describe("nightlyVersion", () => {
  it("stamps the next patch with the UTC date and run number", () => {
    expect(nightlyVersion("0.15.0", DATE, 42)).toBe(VERSION);
  });

  it("keeps an older run below the live build when rerun after UTC midnight", () => {
    const rerun = nightlyVersion("0.15.0", new Date("2027-01-03T00:00:00.000Z"), 41);
    expect(Semver.lt(rerun, nightlyVersion("0.15.0", DATE, 42))).toBe(true);
  });

  it("sorts after the base release and earlier runs, and before the next patch", () => {
    const ordered = [
      "0.15.0",
      nightlyVersion("0.15.0", DATE, 9),
      nightlyVersion("0.15.0", DATE, 10),
      nightlyVersion("0.15.0", new Date("2027-01-03T00:00:00.000Z"), 11),
      "0.15.1",
      nightlyVersion("0.15.1", DATE, 12),
    ];

    expect(ordered.toSorted(Semver.compare)).toEqual(ordered);
  });

  it("sorts after a prerelease base and the release that follows it", () => {
    const version = nightlyVersion("0.16.0-rc.1", DATE, 42);

    expect(version).toBe("0.16.1-nightly.42.20270102");
    expect(Semver.gt(version, "0.16.0")).toBe(true);
  });

  it("rejects an invalid base version or run number", () => {
    expect(() => nightlyVersion("0.15", DATE, 1)).toThrow("not a valid semver version");
    expect(() => nightlyVersion("0.15.0", DATE, 0)).toThrow("positive integer");
    expect(() => nightlyVersion("0.15.0", DATE, Number.NaN)).toThrow("positive integer");
  });
});

describe("staleNightlyAssets", () => {
  const assetsOf = (version: string) => [
    `Scuttle_${version}_x64-setup.exe`,
    `Scuttle_${version}_x64-setup.exe.sig`,
    `Scuttle_${version}_aarch64.app.tar.gz`,
  ];
  const run = (number: number) => assetsOf(`0.15.1-nightly.${number}.20270102`);

  it("keeps the previous live build even when a newer partial upload exists", () => {
    const assets = [
      ...run(9),
      ...run(42),
      "latest.json",
      ...assetsOf("0.14.1-nightly.7.20261230"),
      ...run(10),
      run(41)[0]!,
    ];

    expect(staleNightlyAssets(assets, VERSION, "0.15.1-nightly.10.20270102")).toEqual([
      ...run(9),
      ...assetsOf("0.14.1-nightly.7.20261230"),
      run(41)[0]!,
    ]);
  });

  it("selects nothing for the first or second build", () => {
    expect(staleNightlyAssets([...run(42), "latest.json"], VERSION, undefined)).toEqual([]);
    expect(
      staleNightlyAssets(
        [...run(41), ...run(42), "latest.json"],
        VERSION,
        "0.15.1-nightly.41.20270102",
      ),
    ).toEqual([]);
  });

  it("never selects a newer build or a file it does not recognize", () => {
    const assets = [...run(43), ...run(41), "notes.txt", "Scuttle_0.14.0_x64-setup.exe"];

    expect(staleNightlyAssets(assets, VERSION, "0.15.1-nightly.41.20270102")).toEqual([]);
  });
});

describe("setCargoLockVersion", () => {
  it("changes only the named package", () => {
    const lock = `[[package]]\nname = "scuttle-desktop"\nversion = "0.15.0"\n\n[[package]]\nname = "scuttle-native"\nversion = "0.15.0"\n`;

    expect(setCargoLockVersion(lock, "scuttle-desktop", VERSION)).toBe(
      lock.replace("0.15.0", VERSION),
    );
    expect(() => setCargoLockVersion(lock, "scuttle", VERSION)).toThrow("no scuttle package");
  });
});

describe("nightly.ts stamp", () => {
  const withRepoCopy = (run: (root: string) => void) => {
    const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-nightly-"));
    try {
      const scripts = ["nightly.ts", "updater.ts", "version.ts", "workspace.ts"].map(
        (n) => `scripts/release/${n}`,
      );
      for (const path of ["package.json", "Cargo.lock", ...scripts, ...releaseVersionPaths()]) {
        NodeFS.mkdirSync(NodePath.dirname(NodePath.join(root, path)), { recursive: true });
        NodeFS.copyFileSync(NodePath.join(REPO_ROOT, path), NodePath.join(root, path));
      }
      NodeFS.symlinkSync(
        NodePath.join(REPO_ROOT, "node_modules"),
        NodePath.join(root, "node_modules"),
        "junction",
      );
      run(root);
    } finally {
      NodeFS.rmSync(root, { recursive: true, force: true });
    }
  };
  const stamp = (root: string, version: string) =>
    Bun.spawnSync(["bun", "scripts/release/nightly.ts", "stamp", "--version", version], {
      cwd: root,
      stdout: "pipe",
      stderr: "pipe",
    });

  it("writes the version into every release file and Cargo.lock", () => {
    withRepoCopy((root) => {
      const read = (path: string) => NodeFS.readFileSync(NodePath.join(root, path), "utf8");

      const result = stamp(root, VERSION);

      expect(result.stderr.toString()).toBe("");
      expect(result.exitCode).toBe(0);
      for (const path of releaseVersionPaths()) expect(read(path)).toContain(`"${VERSION}"`);
      expect(read("Cargo.lock")).toMatch(
        new RegExp(`name = "scuttle-desktop"\\r?\\nversion = "${VERSION}"`),
      );
    });
  });

  it("refuses a version that is not a nightly and changes nothing", () => {
    withRepoCopy((root) => {
      const result = stamp(root, "0.15.1");

      expect(result.exitCode).toBe(1);
      expect(result.stderr.toString()).toContain("is not a nightly version");
      expect(NodeFS.readFileSync(NodePath.join(root, "Cargo.lock"), "utf8")).toBe(
        NodeFS.readFileSync(NodePath.join(REPO_ROOT, "Cargo.lock"), "utf8"),
      );
    });
  });
});

describe("release tags", () => {
  it("keep rejecting the rolling nightly tag", () => {
    expect(releaseVersionProblems("nightly", true, [])[0]).toContain('must be "v"');
  });
});
