import { describe, expect, it } from "bun:test";
import {
  DEFAULT_SIDEBAR_SKELETON_HINTS,
  normalizeSidebarSkeletonHints,
  SKULLET_FAST_LOAD_MS,
  SKULLET_REVEAL,
} from "../../src/lib/skeletonLayout.ts";

describe("SKULLET_REVEAL", () => {
  const choose = SKULLET_REVEAL.choose!;
  const baseContext = {
    content: {} as HTMLElement,
    reveal: {} as HTMLElement,
    waited: 0,
    input: false,
    refetch: false,
    height: 400,
    pieces: 12,
  };

  it("holds skeleton fade-in and reveals fast loads instantly without height animation", () => {
    expect(SKULLET_REVEAL.hold).toBe(SKULLET_FAST_LOAD_MS);
    expect(choose({ ...baseContext, waited: 24 })).toEqual({ duration: 0 });
    expect(choose({ ...baseContext, waited: SKULLET_FAST_LOAD_MS - 1 })).toEqual({ duration: 0 });
  });

  it("reveals immediately while the user is interacting", () => {
    expect(choose({ ...baseContext, waited: 600, input: true })).toEqual({ duration: 0 });
  });

  it("crossfades cleanly once a load exceeded the fast threshold", () => {
    expect(choose({ ...baseContext, waited: SKULLET_FAST_LOAD_MS })).toEqual({
      order: "together",
      duration: 150,
    });
  });
});

describe("normalizeSidebarSkeletonHints", () => {
  it("falls back to defaults for invalid input", () => {
    expect(normalizeSidebarSkeletonHints(null)).toEqual(DEFAULT_SIDEBAR_SKELETON_HINTS);
    expect(normalizeSidebarSkeletonHints("bad")).toEqual(DEFAULT_SIDEBAR_SKELETON_HINTS);
  });

  it("clamps counts and preserves valid booleans", () => {
    expect(
      normalizeSidebarSkeletonHints({
        pinnedAgents: 99,
        unpinnedAgents: -4,
        openThreads: 25,
        hasSettled: true,
      }),
    ).toEqual({
      pinnedAgents: 8,
      unpinnedAgents: 0,
      openThreads: 10,
      hasSettled: true,
    });
  });

  it("accepts zero agents and zero threads once workspace has loaded empty", () => {
    expect(
      normalizeSidebarSkeletonHints({
        pinnedAgents: 0,
        unpinnedAgents: 0,
        openThreads: 0,
        hasSettled: false,
      }),
    ).toEqual({
      pinnedAgents: 0,
      unpinnedAgents: 0,
      openThreads: 0,
      hasSettled: false,
    });
  });
});
