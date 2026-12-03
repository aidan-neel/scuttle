export const searchTerms = (query: string): ReadonlyArray<string> =>
  (query.match(/[\p{L}\p{M}\p{N}_-]+/gu) ?? []).slice(0, 8);

export const wholeSearchTermPattern = (terms: ReadonlyArray<string>): RegExp | null => {
  if (terms.length === 0) return null;

  const alternatives = terms.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  return new RegExp(`(?<![\\p{L}\\p{M}\\p{N}_])(${alternatives})(?![\\p{L}\\p{M}\\p{N}_])`, "iu");
};
