import { afterEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { parseHostCommand } from "../src/bun/hostCommand.ts";
import { readUpdateTrack, writeUpdateTrack } from "../src/bun/updateTrack.ts";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) NodeFS.rmSync(dir, { recursive: true, force: true });
});

const makeTempDir = (): string => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-update-track-"));
  tempDirs.push(dir);
  return dir;
};

describe("update track persistence", () => {
  it("uses the fallback track when nothing is saved", () => {
    expect(readUpdateTrack(makeTempDir(), "stable")).toBe("stable");
    expect(readUpdateTrack(makeTempDir(), "prerelease")).toBe("prerelease");
  });

  it("reads back the track saved in update-track.json", () => {
    const dir = NodePath.join(makeTempDir(), "nested");
    writeUpdateTrack(dir, "prerelease");

    expect(
      JSON.parse(NodeFS.readFileSync(NodePath.join(dir, "update-track.json"), "utf8")),
    ).toEqual({ track: "prerelease" });
    expect(readUpdateTrack(dir, "stable")).toBe("prerelease");
  });

  it("ignores a corrupt or unknown saved track", () => {
    const dir = makeTempDir();
    const file = NodePath.join(dir, "update-track.json");
    NodeFS.writeFileSync(file, "{not json");
    expect(readUpdateTrack(dir, "stable")).toBe("stable");
    NodeFS.writeFileSync(file, JSON.stringify({ track: "nightly" }));
    expect(readUpdateTrack(dir, "stable")).toBe("stable");
  });
});

describe("updater.setTrack host command", () => {
  it("accepts a known track and rejects anything else", () => {
    expect(
      parseHostCommand({ kind: "updater.setTrack", requestId: "upd-1", track: "prerelease" }),
    ).toEqual({ kind: "updater.setTrack", requestId: "upd-1", track: "prerelease" });
    expect(parseHostCommand({ kind: "updater.setTrack", track: "nightly" })).toBeNull();
    expect(parseHostCommand({ kind: "updater.setTrack" })).toBeNull();
  });
});
