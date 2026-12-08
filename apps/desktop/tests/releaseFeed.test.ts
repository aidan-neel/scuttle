import { describe, expect, it } from "bun:test";
import { compareVersion, defaultReleaseTrack, isPrereleaseBuild } from "../src/bun/releaseFeed.ts";

describe("compareVersion", () => {
  it("orders releases, prereleases, and rejects garbage", () => {
    expect(compareVersion("0.4.1", "0.4.2")).toBe(-1);
    expect(compareVersion("0.4.2", "v0.4.2")).toBe(0);
    expect(compareVersion("0.5.0", "0.4.2")).toBe(1);
    expect(compareVersion("0.4.2-dev", "0.4.2")).toBe(-1);
    expect(compareVersion("0.4.2-dev", "0.5.1")).toBe(-1);
    expect(compareVersion("latest", "0.4.2")).toBeNull();
  });

  it("compares numeric prerelease parts as numbers", () => {
    expect(compareVersion("0.6.0-beta.9", "0.6.0-beta.10")).toBe(-1);
    expect(compareVersion("0.6.0-beta.2", "0.6.0-rc.1")).toBe(-1);
    expect(compareVersion("0.6.0-rc.1", "0.6.0-rc.1-canary")).toBe(-1);
    expect(compareVersion("0.6.0-rc", "0.6.0-rc.1")).toBe(-1);
  });
});

describe("defaultReleaseTrack", () => {
  it("starts dev and stable builds on Stable and prerelease builds on Beta", () => {
    expect(defaultReleaseTrack("0.4.2-dev")).toBe("stable");
    expect(defaultReleaseTrack("0.5.1")).toBe("stable");
    expect(defaultReleaseTrack("0.6.0-beta.1")).toBe("prerelease");
    expect(defaultReleaseTrack("0.5.1-canary")).toBe("prerelease");
    expect(isPrereleaseBuild("0.4.2-dev")).toBe(false);
  });
});
