export type FrontmatterValue = string | ReadonlyArray<string>;

const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---/;

export const unquoteYaml = (value: string): string => {
  const trimmed = value.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, "\\");
  }
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  return trimmed;
};

const parseInlineList = (value: string): ReadonlyArray<string> | null => {
  if (!value.startsWith("[") || !value.endsWith("]")) return null;
  return value
    .slice(1, -1)
    .split(",")
    .map(unquoteYaml)
    .filter((item) => item.length > 0);
};

export const parseFrontmatter = (markdown: string): Readonly<Record<string, FrontmatterValue>> => {
  const match = FRONTMATTER_RE.exec(markdown);
  if (!match) return {};
  const fields: Record<string, FrontmatterValue> = {};
  let listKey: string | null = null;
  for (const line of match[1]!.split(/\r?\n/)) {
    const item = /^\s+-\s+(.*)$/.exec(line);
    if (item && listKey !== null) {
      const current = fields[listKey];
      fields[listKey] = [...(Array.isArray(current) ? current : []), unquoteYaml(item[1]!)];
      continue;
    }
    const idx = line.indexOf(":");
    listKey = null;
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    const raw = line.slice(idx + 1).trim();
    if (key.length === 0) continue;
    if (raw.length === 0) {
      listKey = key;
      fields[key] = [];
      continue;
    }
    fields[key] = parseInlineList(raw) ?? unquoteYaml(raw);
  }
  return fields;
};

export const frontmatterString = (
  fields: Readonly<Record<string, FrontmatterValue>>,
  key: string,
): string | undefined => {
  const value = fields[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
};

export const frontmatterList = (
  fields: Readonly<Record<string, FrontmatterValue>>,
  key: string,
): ReadonlyArray<string> => {
  const value = fields[key];
  if (value === undefined) return [];
  if (typeof value !== "string") return value.filter((item) => item.length > 0);
  return value
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
};

export const frontmatterBoolean = (
  fields: Readonly<Record<string, FrontmatterValue>>,
  key: string,
): boolean | undefined => {
  const value = frontmatterString(fields, key)?.toLowerCase();
  const parsed: Record<string, boolean> = { true: true, false: false };
  return value === undefined ? undefined : parsed[value];
};

export const parseSkillFrontmatter = (
  markdown: string,
  fallbackId: string,
): { readonly name: string; readonly description: string; readonly hidden: boolean } => {
  const fields = parseFrontmatter(markdown);
  return {
    name: frontmatterString(fields, "name") ?? fallbackId,
    description: frontmatterString(fields, "description") ?? "",
    hidden: frontmatterBoolean(fields, "disable-model-invocation") === true,
  };
};
