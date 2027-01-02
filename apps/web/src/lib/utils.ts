import { type CnFunction, createCn } from "cn/config";

// The names of the `--text-*` sizes in index.css and captains.css. An unlisted one merges as a colour and is dropped.
export const TEXT_SIZES = [
  "meta",
  "label",
  "button",
  "body",
  "prompt",
  "title",
  "micro",
  "question",
  "verdict",
  "value",
];

// The names of the `--radius-*` corners. An unlisted one survives beside the corner that overrides it.
export const RADII = [
  "chip",
  "control",
  "row",
  "card",
  "canvas",
  "composer",
  "composer-tall",
  "dialog",
  "key",
  "option",
  "bubble",
  "bubble-tail",
  "dock",
];

// The names of the `--shadow-*` utilities. An unlisted one merges as a shadow colour and survives an override.
export const SHADOWS = ["raised", "primary", "focus", "dialog", "menu", "popover", "modal"];

const CACHE_MAX = 1024;

let merge: CnFunction | null = null;

const engine = (): CnFunction => {
  merge ??= createCn({
    extend: { theme: { text: TEXT_SIZES, radius: RADII, shadow: SHADOWS } },
    cacheSize: 2048,
  });
  return merge;
};

const results = new Map<string, string>();

const merged = (value: string): string => {
  const hit = results.get(value);
  if (hit !== undefined) return hit;
  const result = engine()(value);
  if (results.size >= CACHE_MAX) results.clear();
  results.set(value, result);
  return result;
};

/** `cn`, with the common all-string calls answered from a bounded map. */
export const cn: CnFunction = (...inputs) => {
  if (inputs.length === 0) return "";

  let joined = "";
  for (const input of inputs) {
    if (!input) continue;
    if (typeof input !== "string") return engine()(...inputs);
    joined = joined === "" ? input : `${joined} ${input}`;
  }

  return joined === "" ? "" : merged(joined);
};
