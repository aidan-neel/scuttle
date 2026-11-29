import type { SpeechCustomWordEntry } from "@scuttle/contracts";

export const MAX_DICTIONARY_ENTRIES = 100;
export const MAX_ALIASES = 8;
export const MAX_TERM_LENGTH = 50;

const keyOf = (value: string): string => value.trim().normalize("NFC").toLocaleLowerCase();
const clean = (value: string): string => value.replace(/\s+/g, " ").trim();

export const parseAliases = (input: string): ReadonlyArray<string> =>
  input.split(",").map(clean).filter(Boolean);

export const formatAliases = (aliases: ReadonlyArray<string>): string => aliases.join(", ");

export function validateDictionary(entries: ReadonlyArray<SpeechCustomWordEntry>): string | null {
  if (entries.length > MAX_DICTIONARY_ENTRIES) {
    return `A dictionary holds at most ${MAX_DICTIONARY_ENTRIES} terms.`;
  }
  const seen = new Set<string>();
  for (const { term, aliases } of entries) {
    if (clean(term).length === 0) return "Every entry needs a term.";
    if (aliases.length > MAX_ALIASES) return `"${term}" has more than ${MAX_ALIASES} aliases.`;
    for (const spelling of [term, ...aliases]) {
      if (clean(spelling).length > MAX_TERM_LENGTH) {
        return `"${spelling}" is longer than ${MAX_TERM_LENGTH} characters.`;
      }
      const key = keyOf(spelling);
      if (seen.has(key)) return `"${clean(spelling)}" appears more than once.`;
      seen.add(key);
    }
  }
  return null;
}

export function upsertEntry(
  entries: ReadonlyArray<SpeechCustomWordEntry>,
  index: number | null,
  draft: { readonly term: string; readonly aliases: string },
): ReadonlyArray<SpeechCustomWordEntry> {
  const entry = { term: clean(draft.term), aliases: parseAliases(draft.aliases) };
  if (index === null) return [...entries, entry];
  return entries.map((existing, at) => (at === index ? entry : existing));
}

const escapeRegex = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function applyAliasPreview(
  text: string,
  entries: ReadonlyArray<SpeechCustomWordEntry>,
): string {
  const replacements = entries
    .flatMap(({ term, aliases }) => aliases.map((alias) => ({ alias: clean(alias), term })))
    .filter(({ alias }) => alias.length > 0)
    .toSorted((a, b) => b.alias.length - a.alias.length);
  if (replacements.length === 0) return text;
  const lookup = new Map(replacements.map(({ alias, term }) => [keyOf(alias), term]));
  const pattern = new RegExp(
    `(?<![\\p{L}\\p{N}])(?:${replacements
      .map(({ alias }) => escapeRegex(alias).replace(/ /g, "\\s+"))
      .join("|")})(?![\\p{L}\\p{N}])`,
    "giu",
  );
  return text.replace(pattern, (match) => lookup.get(keyOf(clean(match))) ?? match);
}
