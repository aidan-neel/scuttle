import type { ModelSelection } from "./provider.ts";

export const REVIEW_LIMITS = {
  panel: { min: 2, max: 6 },
  council: { min: 3, max: 4 },
} as const;

const modelName = (seat: ModelSelection) =>
  seat.model.toLowerCase().split("/").at(-1) ?? seat.model;

export const reviewVendor = (seat: ModelSelection) => {
  const name = modelName(seat);
  if (/^(claude|opus|sonnet|haiku)/.test(name)) return "anthropic";
  if (/^(gpt|codex|o[134]-)/.test(name)) return "openai";
  if (/^(gemini|gemma)/.test(name)) return "google";
  if (name.startsWith("deepseek")) return "deepseek";
  if (seat.model.includes("/")) return seat.model.split("/")[0]?.toLowerCase();
  switch (seat.providerKind) {
    case "codex":
      return "openai";
    case "claude":
      return "anthropic";
    case "antigravity":
      return "google";
    default:
      return seat.providerKind;
  }
};

export function reviewGroupError(
  group: keyof typeof REVIEW_LIMITS,
  seats: ReadonlyArray<ModelSelection>,
) {
  const { min, max } = REVIEW_LIMITS[group];
  if (seats.length < min || seats.length > max) return "Choose " + min + " to " + max + " models.";
  if (new Set(seats.map(modelName)).size !== seats.length)
    return "Choose a different model for each seat.";
  if (group === "panel") return null;
  if (new Set(seats.map(reviewVendor)).size !== seats.length)
    return "Choose a different vendor for each council seat.";
  if (
    seats.some((seat) => seat.effort !== "high" && seat.effort !== "xhigh" && seat.effort !== "max")
  )
    return "Set every council seat to High effort or above.";
  return null;
}
