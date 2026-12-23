import type { ProviderSnapshot } from "@scuttle/contracts";
import { displayModelName, upstreamOf } from "./modelGrouping.ts";

const BRANDED_WORDS: Readonly<Record<string, string>> = {
  ai: "AI",
  codestral: "Codestral",
  deepseek: "DeepSeek",
  glm: "GLM",
  gpt: "GPT",
  minimax: "MiniMax",
  oss: "OSS",
  swe: "SWE",
};

const HYPHENATED_FAMILIES = new Set(["GPT", "GLM"]);
const RELEASE_DATE = /^\d{8}$/;
const VERSION_PART = /^\d{1,2}$/;
const VERSION = /^\d+(\.\d+)*$/;

const titleWord = (word: string): string =>
  BRANDED_WORDS[word.toLowerCase()] ?? `${word.charAt(0).toUpperCase()}${word.slice(1)}`;

/** Joins neighbouring version digits, so `opus-5-5` reads as one `5.5`. */
const joinVersions = (words: ReadonlyArray<string>): ReadonlyArray<string> => {
  const joined: Array<string> = [];
  for (const word of words) {
    const previous = joined.at(-1);
    if (previous !== undefined && VERSION_PART.test(word) && VERSION.test(previous)) {
      joined[joined.length - 1] = `${previous}.${word}`;
    } else {
      joined.push(word);
    }
  }
  return joined;
};

/** `claude-opus-5-5` as `Claude Opus 5.5`, `gpt-5-4` as `GPT-5.4`. */
export const formatModelSlug = (slug: string): string => {
  const model = slug.slice(slug.lastIndexOf("/") + 1);
  const words = joinVersions(
    model.split(/[-_\s]+/).filter((word) => word !== "" && !RELEASE_DATE.test(word)),
  ).map(titleWord);
  const [family, version, ...rest] = words;
  if (family === undefined) return slug;
  if (version === undefined || !HYPHENATED_FAMILIES.has(family)) return words.join(" ");
  return [`${family}-${version}`, ...rest].join(" ");
};

/** The provider catalog's name for a model, or a readable name when the catalog only has its slug. */
export const modelLabel = (providers: ReadonlyArray<ProviderSnapshot>, slug: string): string => {
  const found = providers.flatMap((provider) => provider.models).find((m) => m.slug === slug);
  if (found === undefined || found.name === slug) return formatModelSlug(slug);

  return displayModelName(found, upstreamOf(slug));
};
