import { describe, expect, test } from "bun:test";
import { formatParentSteer, parseParentSteer } from "../src/crewSteer.ts";

describe("parent steer prompt", () => {
  test("a formatted steer parses back to the parent's message", () => {
    const prompt = formatParentSteer("Skip the cache.\n\nReport when done.");

    expect(prompt).toBe(
      "Message from your parent while you work:\n\nSkip the cache.\n\nReport when done.",
    );
    expect(parseParentSteer(prompt)).toBe("Skip the cache.\n\nReport when done.");
  });

  test("a prompt without the steer lead is not a steer", () => {
    expect(parseParentSteer("Fix the sidebar rows.")).toBeUndefined();
    expect(parseParentSteer("[Peer message from SIVI-4]:\nSkip the cache.")).toBeUndefined();
  });

  test("the steer lead only counts at the start of the prompt", () => {
    expect(parseParentSteer(`Note:\n${formatParentSteer("Skip the cache.")}`)).toBeUndefined();
  });
});
