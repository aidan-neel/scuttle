import { describe, expect, test } from "bun:test";
import { ProjectId } from "@scuttle/shared/ids";
import {
  addIgnoredPaths,
  checkResultLabel,
  mergeReviewSettings,
  normalizeMentionHandle,
  pollIntervalOptions,
  removeIgnoredPath,
  setProjectReviewed,
} from "@/components/reviews/reviewSettingsPatch.ts";
import { FAST_MODEL, makeSettings } from "./reviewFixtures.ts";

describe("mergeReviewSettings", () => {
  test("merges one trigger without losing the others", () => {
    const settings = makeSettings();
    const next = mergeReviewSettings(settings, { triggers: { onMention: false } });
    expect(next.triggers).toEqual({ ...settings.triggers, onMention: false });
    expect(next.posting).toEqual(settings.posting);
  });

  test("merges posting and top-level fields together", () => {
    const next = mergeReviewSettings(makeSettings(), {
      autoReviewEnabled: true,
      posting: { maxInlineComments: 3 },
    });
    expect(next.autoReviewEnabled).toBe(true);
    expect(next.posting).toEqual({
      postResultsToPr: true,
      maxInlineComments: 3,
      checkThreshold: "high",
    });
  });

  test("clears a model when the patch sets it to null", () => {
    const settings = makeSettings({ modelSelection: FAST_MODEL });
    expect(mergeReviewSettings(settings, { modelSelection: null }).modelSelection).toBeNull();
    expect(mergeReviewSettings(settings, { mode: "deep" }).modelSelection).not.toBeNull();
  });
});

test("setProjectReviewed excludes a project once and brings it back", () => {
  const [one, two] = [ProjectId.make("p1"), ProjectId.make("p2")];
  expect(setProjectReviewed([one], two, false)).toEqual([one, two]);
  expect(setProjectReviewed([one, two], two, false)).toEqual([one, two]);
  expect(setProjectReviewed([one, two], one, true)).toEqual([two]);
});

test("ignored paths accept a pasted list, and skip blanks and repeats", () => {
  expect(addIgnoredPaths(["dist/**"], " **/*.snap, dist/**\n\nbun.lock ")).toEqual([
    "dist/**",
    "**/*.snap",
    "bun.lock",
  ]);
  expect(addIgnoredPaths(["dist/**"], "  ")).toEqual(["dist/**"]);
  expect(removeIgnoredPath(["dist/**", "bun.lock"], "dist/**")).toEqual(["bun.lock"]);
});

test("normalizeMentionHandle keeps one @ and rejects an empty name", () => {
  expect(normalizeMentionHandle("scuttle")).toBe("@scuttle");
  expect(normalizeMentionHandle(" @@review bot ")).toBe("@reviewbot");
  expect(normalizeMentionHandle(" @ ")).toBeNull();
});

test("pollIntervalOptions keeps an unusual saved interval, in order", () => {
  expect(pollIntervalOptions(5).map((option) => option.value)).toEqual([
    "1",
    "2",
    "5",
    "10",
    "15",
    "30",
    "60",
  ]);
  expect(pollIntervalOptions(7).map((option) => option.label)).toEqual([
    "Every minute",
    "Every 2 minutes",
    "Every 5 minutes",
    "Every 7 minutes",
    "Every 10 minutes",
    "Every 15 minutes",
    "Every 30 minutes",
    "Every hour",
  ]);
});

test("checkResultLabel says what the check did", () => {
  expect(checkResultLabel(1, 3)).toBe("Started 1 review");
  expect(checkResultLabel(2, 3)).toBe("Started 2 reviews");
  expect(checkResultLabel(0, 3)).toBe("Nothing new");
  expect(checkResultLabel(0, 0)).toBe("No projects");
});
