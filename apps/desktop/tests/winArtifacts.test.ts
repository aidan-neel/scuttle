import { afterEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  assertWindowsReleaseArtifacts,
  expectedWindowsReleaseArtifacts,
  readWindowsInstaller,
} from "../../../scripts/desktop-win-artifacts.ts";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) NodeFS.rmSync(dir, { recursive: true, force: true });
});

const makeArtifacts = (names: readonly string[], content = "x") => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-win-artifacts-test-"));
  tempDirs.push(dir);
  for (const name of names) NodeFS.writeFileSync(NodePath.join(dir, name), content);
  return dir;
};

describe("Windows release artifacts", () => {
  it("expects Electrobun's stable installer and update feed names", () => {
    expect(expectedWindowsReleaseArtifacts("stable")).toEqual([
      "win-x64-Scuttle-Setup.zip",
      "stable-win-x64-update.json",
      "stable-win-x64-checksum.json",
      "stable-win-x64-Scuttle.tar.zst",
    ]);
  });

  it("keeps the channel in every canary name", () => {
    expect(expectedWindowsReleaseArtifacts("canary")).toEqual([
      "canary-win-x64-Scuttle-Setup-canary.zip",
      "canary-win-x64-update.json",
      "canary-win-x64-checksum.json",
      "canary-win-x64-Scuttle-canary.tar.zst",
    ]);
  });

  it("passes when every artifact exists", () => {
    const dir = makeArtifacts(expectedWindowsReleaseArtifacts("stable"));
    expect(() => assertWindowsReleaseArtifacts("stable", dir)).not.toThrow();
  });

  it("names the missing installer when the build did not write it", () => {
    const dir = makeArtifacts(expectedWindowsReleaseArtifacts("stable").slice(1));
    expect(() => assertWindowsReleaseArtifacts("stable", dir)).toThrow(
      "missing win-x64-Scuttle-Setup.zip in",
    );
  });

  it("fails when an artifact is empty", () => {
    const dir = makeArtifacts(expectedWindowsReleaseArtifacts("stable"), "");
    expect(() => assertWindowsReleaseArtifacts("stable", dir)).toThrow("missing");
  });

  it("fails when the artifacts directory is absent", () => {
    const dir = NodePath.join(makeArtifacts([]), "nope");
    expect(() => assertWindowsReleaseArtifacts("canary", dir)).toThrow("found: nothing");
  });

  it("is what the website installers download, not the Windows CLI binary", () => {
    const [installer] = expectedWindowsReleaseArtifacts("stable");
    const publicDir = NodePath.resolve(import.meta.dirname, "../../site/public");
    const read = (name: string) => NodeFS.readFileSync(NodePath.join(publicDir, name), "utf8");
    const wslPattern = new RegExp(
      /wsl\) echo '([^']+)'/u.exec(read("install.sh"))?.[1] ?? "^$",
      "i",
    );

    expect(read("install.ps1")).toContain(`-eq '${installer}'`);
    expect(`https://example.invalid/v1.0.0/${installer}`).toMatch(wslPattern);
    expect("https://example.invalid/v1.0.0/scuttle-windows-x64.exe").not.toMatch(wslPattern);
  });

  it("expects no artifacts from a dev build", () => {
    expect(() => assertWindowsReleaseArtifacts("dev", makeArtifacts([]))).not.toThrow();
  });
});

const METADATA =
  '{"identifier":"dev.scuttle.app","name":"Scuttle","channel":"stable","hash":"abc"}';

const makeSetupDir = (files: Readonly<Record<string, string>>) => {
  const dir = makeArtifacts([]);
  NodeFS.mkdirSync(NodePath.join(dir, ".installer"));
  for (const [name, content] of Object.entries(files)) {
    NodeFS.writeFileSync(NodePath.join(dir, name), content);
  }
  return dir;
};

describe("Windows installer folder", () => {
  const complete = {
    "Scuttle-Setup.exe": "MZ",
    ".installer/Scuttle-Setup.metadata.json": METADATA,
    ".installer/Scuttle-Setup.tar.zst": "zst",
  };

  it("reads the payload that Setup.exe installs", () => {
    const { checks, installer } = readWindowsInstaller(makeSetupDir(complete));

    expect(checks.every((check) => check.ok)).toBe(true);
    expect(installer?.metadata.hash).toBe("abc");
    expect(installer?.archivePath).toEndWith("Scuttle-Setup.tar.zst");
  });

  it.each(Object.keys(complete))("fails when %s is missing", (missing) => {
    const files = Object.fromEntries(Object.entries(complete).filter(([name]) => name !== missing));
    const { checks } = readWindowsInstaller(makeSetupDir(files));

    expect(checks.some((check) => !check.ok)).toBe(true);
  });
});
