import { describe, expect, it } from "bun:test";
import {
  nextReleaseVersion,
  parseReleaseTag,
  releaseVersionProblems,
  setManifestVersion,
  type WorkspaceManifest,
} from "../../../scripts/release/version.ts";
import { readWorkspaceManifests } from "../../../scripts/release/workspace.ts";

const manifests = (version: string): readonly WorkspaceManifest[] => [
  { path: "apps/desktop/package.json", version },
  { path: "packages/shared/package.json", version },
];

describe("parseReleaseTag", () => {
  it("returns the version of a v-prefixed semver tag", () => {
    expect(parseReleaseTag("v1.2.3")).toBe("1.2.3");
    expect(parseReleaseTag("v1.2.3-rc.1")).toBe("1.2.3-rc.1");
  });

  it("rejects a tag without the v prefix or with a loose version", () => {
    expect(() => parseReleaseTag("1.2.3")).toThrow('must be "v" followed by a semver version');
    expect(() => parseReleaseTag("v1.2")).toThrow('must be "v" followed by a semver version');
    expect(() => parseReleaseTag("v01.2.3")).toThrow('must be "v" followed by a semver version');
  });
});

describe("nextReleaseVersion", () => {
  it("applies semver bumps, using the preid for prereleases", () => {
    expect(nextReleaseVersion("0.2.0", "patch", "rc")).toBe("0.2.1");
    expect(nextReleaseVersion("0.2.0", "minor", "rc")).toBe("0.3.0");
    expect(nextReleaseVersion("0.2.0", "major", "rc")).toBe("1.0.0");
    expect(nextReleaseVersion("0.2.0", "preminor", "rc")).toBe("0.3.0-rc.0");
    expect(nextReleaseVersion("0.3.0-rc.0", "prerelease", "rc")).toBe("0.3.0-rc.1");
    expect(nextReleaseVersion("0.3.0-rc.1", "minor", "rc")).toBe("0.3.0");
  });

  it("accepts an explicit newer version with or without the v prefix", () => {
    expect(nextReleaseVersion("0.2.0", "0.4.0", "rc")).toBe("0.4.0");
    expect(nextReleaseVersion("0.2.0", "v0.4.0-beta.2", "rc")).toBe("0.4.0-beta.2");
  });

  it("rejects an explicit version that is not newer than the current one", () => {
    expect(() => nextReleaseVersion("0.2.0", "0.2.0", "rc")).toThrow("must be newer");
    expect(() => nextReleaseVersion("0.2.0", "0.1.9", "rc")).toThrow("must be newer");
  });

  it("rejects a prerelease bump whose preid sorts below the current one", () => {
    expect(() => nextReleaseVersion("0.3.0-rc.1", "prerelease", "beta")).toThrow("must be newer");
  });

  it("rejects a target that is neither a bump nor a version", () => {
    expect(() => nextReleaseVersion("0.2.0", "next", "rc")).toThrow("is not a version or a bump");
  });
});

describe("setManifestVersion", () => {
  it("changes only the top-level version and keeps the formatting", () => {
    const manifest = `{\n  "name": "@scuttle/web",\n  "version": "0.2.0",\n  "private": true,\n  "devDependencies": {\n    "x": "0.2.0"\n  }\n}\n`;
    expect(setManifestVersion(manifest, "0.3.0")).toBe(manifest.replace('"0.2.0",', '"0.3.0",'));
  });

  it("fails when the manifest has no version field", () => {
    expect(() => setManifestVersion(`{ "name": "x" }`, "1.0.0")).toThrow('no "version" field');
  });
});

describe("releaseVersionProblems", () => {
  it("passes when every package matches a stable tag that is not a prerelease", () => {
    expect(releaseVersionProblems("v0.3.0", false, manifests("0.3.0"))).toEqual([]);
  });

  it("passes when every package matches a prerelease tag marked as a prerelease", () => {
    expect(releaseVersionProblems("v0.3.0-rc.1", true, manifests("0.3.0-rc.1"))).toEqual([]);
  });

  it("names each package whose version differs from the tag", () => {
    const problems = releaseVersionProblems("v0.3.0", null, [
      { path: "apps/desktop/package.json", version: "0.3.0" },
      { path: "apps/web/package.json", version: "0.2.0" },
      { path: "apps/site/package.json", version: null },
    ]);
    expect(problems).toHaveLength(2);
    expect(problems[0]).toContain("apps/web/package.json has version 0.2.0");
    expect(problems[1]).toContain("apps/site/package.json has version (none)");
  });

  it("rejects a stable version published as a prerelease, and the reverse", () => {
    expect(releaseVersionProblems("v0.3.0", true, manifests("0.3.0"))[0]).toContain(
      "marked as a prerelease but has no prerelease suffix",
    );
    expect(releaseVersionProblems("v0.3.0-rc.1", false, manifests("0.3.0-rc.1"))[0]).toContain(
      "is not marked as a prerelease",
    );
  });

  it("reports a malformed tag instead of throwing", () => {
    expect(releaseVersionProblems("release-1", null, manifests("1.0.0"))[0]).toContain(
      'must be "v" followed by a semver version',
    );
  });
});

describe("readWorkspaceManifests", () => {
  it("finds every workspace package and they all share one version", () => {
    const found = readWorkspaceManifests();
    expect(found.map((manifest) => manifest.path)).toContain("apps/desktop/package.json");
    expect(found.map((manifest) => manifest.path)).toContain("packages/shared/package.json");
    expect(new Set(found.map((manifest) => manifest.version)).size).toBe(1);
  });
});
