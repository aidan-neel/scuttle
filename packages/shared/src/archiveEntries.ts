export const safeArchiveSegments = (entry: string): ReadonlyArray<string> | undefined => {
  const normalized = entry.trim().replaceAll("\\", "/").replace(/^\.\//u, "");
  const segments = normalized.split("/").filter(Boolean);
  return !segments.length ||
    normalized[0] === "/" ||
    /^[A-Za-z]:/u.test(normalized) ||
    segments.some((segment) => segment === "." || segment === "..")
    ? undefined
    : segments;
};

export const validateArchiveEntries = (listing: string): boolean =>
  listing
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean)
    .every((line) => line === "./" || safeArchiveSegments(line) !== undefined);
