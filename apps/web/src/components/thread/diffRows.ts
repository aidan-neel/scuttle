export type DiffRowKind = "add" | "remove";

export const diffRowKind = (line: string): DiffRowKind | null => {
  if (line.startsWith("+++") || line.startsWith("---")) return null;
  if (line.startsWith("+")) return "add";
  if (line.startsWith("-")) return "remove";
  return null;
};

export const diffRowKinds = (code: string): ReadonlyArray<DiffRowKind | null> =>
  code.split("\n").map(diffRowKind);
