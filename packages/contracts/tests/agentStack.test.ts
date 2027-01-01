import { describe, expect, test } from "bun:test";
import * as Schema from "effect/Schema";
import {
  AddExternalSkillInput,
  MAX_EXTERNAL_SKILL_CHECK_HOURS,
  MODEL_INSTRUCTIONS_MAX_CHARS,
  modelInstructionsProviderFor,
  UpdateModelInstructionsInput,
} from "../src/index.ts";

const acceptsSkill = Schema.is(AddExternalSkillInput);
const acceptsInstructions = Schema.is(UpdateModelInstructionsInput);

describe("model instructions", () => {
  test("only providers with a profile of their own resolve to one", () => {
    expect(modelInstructionsProviderFor("claude")).toBe("claude");
    expect(modelInstructionsProviderFor("muse")).toBe("muse");
    expect(modelInstructionsProviderFor("devin")).toBeNull();
    expect(modelInstructionsProviderFor("cursor")).toBeNull();
  });

  test("an update takes text up to the limit", () => {
    expect(acceptsInstructions({ content: "a".repeat(MODEL_INSTRUCTIONS_MAX_CHARS) })).toBe(true);
    expect(acceptsInstructions({ content: "a".repeat(MODEL_INSTRUCTIONS_MAX_CHARS + 1) })).toBe(
      false,
    );
  });
});

describe("external skill input", () => {
  test("needs only a repository", () => {
    expect(acceptsSkill({ repoUrl: "acme/release-notes" })).toBe(true);
    expect(acceptsSkill({ branch: "main" })).toBe(false);
  });

  test("checks at most hourly and at least monthly", () => {
    const every = (checkIntervalHours: number) =>
      acceptsSkill({ repoUrl: "acme/release-notes", checkIntervalHours });

    expect(every(1)).toBe(true);
    expect(every(MAX_EXTERNAL_SKILL_CHECK_HOURS)).toBe(true);
    expect(every(0)).toBe(false);
    expect(every(1.5)).toBe(false);
    expect(every(MAX_EXTERNAL_SKILL_CHECK_HOURS + 1)).toBe(false);
  });

  test("knows two activations", () => {
    const activated = (activation: string) =>
      acceptsSkill({ repoUrl: "acme/release-notes", activation });

    expect(activated("slash")).toBe(true);
    expect(activated("always")).toBe(true);
    expect(activated("sometimes")).toBe(false);
  });
});
