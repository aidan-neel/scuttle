import { describe, expect, it } from "bun:test";
import { workerMemoryEnv } from "../../src/providers/workerEnv.ts";

const noOverride: Record<string, string | undefined> = {};

describe("workerMemoryEnv", () => {
  it("caps the heap at 1024 MiB by default", () => {
    expect(workerMemoryEnv(undefined, noOverride)).toEqual({
      NODE_OPTIONS: "--max-old-space-size=1024",
    });
    expect(workerMemoryEnv("   ", noOverride)).toEqual({
      NODE_OPTIONS: "--max-old-space-size=1024",
    });
  });

  it("preserves existing flags in NODE_OPTIONS", () => {
    expect(workerMemoryEnv("--enable-source-maps", noOverride)).toEqual({
      NODE_OPTIONS: "--enable-source-maps --max-old-space-size=1024",
    });
  });

  it("respects an existing old-space flag in NODE_OPTIONS", () => {
    expect(workerMemoryEnv("--max-old-space-size=2048", noOverride)).toEqual({});
    expect(workerMemoryEnv("--enable-source-maps --max-old-space-size 2048", noOverride)).toEqual(
      {},
    );
  });

  it("honors the override", () => {
    expect(workerMemoryEnv(undefined, { SCUTTLE_WORKER_MAX_OLD_SPACE_MB: "512" })).toEqual({
      NODE_OPTIONS: "--max-old-space-size=512",
    });
    expect(workerMemoryEnv(undefined, { SCUTTLE_WORKER_MAX_OLD_SPACE_MB: "256" })).toEqual({
      NODE_OPTIONS: "--max-old-space-size=256",
    });
    expect(workerMemoryEnv(undefined, { SCUTTLE_WORKER_MAX_OLD_SPACE_MB: "16384" })).toEqual({
      NODE_OPTIONS: "--max-old-space-size=16384",
    });
  });

  it("disables the cap on 0 or off", () => {
    expect(workerMemoryEnv(undefined, { SCUTTLE_WORKER_MAX_OLD_SPACE_MB: "0" })).toEqual({});
    expect(
      workerMemoryEnv("--enable-source-maps", { SCUTTLE_WORKER_MAX_OLD_SPACE_MB: "off" }),
    ).toEqual({});
    expect(workerMemoryEnv(undefined, { SCUTTLE_WORKER_MAX_OLD_SPACE_MB: " OFF " })).toEqual({});
  });

  it("falls back to 1024 MiB on invalid or out-of-range values", () => {
    for (const value of ["abc", "512.5", "-5", "255", "16385", ""]) {
      expect(workerMemoryEnv(undefined, { SCUTTLE_WORKER_MAX_OLD_SPACE_MB: value })).toEqual({
        NODE_OPTIONS: "--max-old-space-size=1024",
      });
    }
  });
});
