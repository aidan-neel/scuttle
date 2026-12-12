import { expect, test } from "bun:test";
import { ProviderId } from "@scuttle/shared/ids";
import { reviewGroupError, type ModelSelection } from "../src/index.ts";

const seat = (model: string): ModelSelection => ({
  model,
  providerId: ProviderId.make("test"),
  providerKind: "opencode",
  effort: "high",
});
const a = seat("anthropic/claude-opus");
const b = seat("openai/gpt-6");
const c = seat("google/gemini-4");

test("Review requires two to six distinct models even across provider accounts", () => {
  expect(reviewGroupError("panel", [a, b])).toBeNull();
  expect(reviewGroupError("panel", [a])).toContain("2 to 6");
  expect(reviewGroupError("panel", [a, seat("claude-opus")])).toContain("different model");
  expect(
    reviewGroupError(
      "panel",
      Array.from({ length: 7 }, (_, i) => seat("model-" + i)),
    ),
  ).toContain("2 to 6");
});

test("Council requires three or four vendors and high effort", () => {
  expect(reviewGroupError("council", [a, b, c])).toBeNull();
  expect(reviewGroupError("council", [a, b])).toContain("3 to 4");
  expect(reviewGroupError("council", [a, b, seat("claude-sonnet")])).toContain("vendor");
  expect(reviewGroupError("council", [a, b, { ...c, effort: "medium" }])).toContain("High");
});
