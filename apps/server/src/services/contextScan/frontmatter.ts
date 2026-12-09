import * as Schema from "effect/Schema";

export type FrontmatterFields = Readonly<Record<string, unknown>>;

const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---/;

const BARE_SCALAR_LINE_RE = /^([A-Za-z0-9_-]+):[ \t]+([^\s[{"'|>].*)$/;

const FieldsSchema = Schema.Record(Schema.String, Schema.Unknown);

const decodeFields = Schema.decodeUnknownOption(FieldsSchema);

const parseYamlFields = (yaml: string): FrontmatterFields | null => {
  try {
    const fields = decodeFields(Bun.YAML.parse(yaml));
    return fields._tag === "Some" ? fields.value : null;
  } catch {
    return null;
  }
};

/** Quotes bare one-line values so unquoted glob lists and colons in descriptions still parse. */
const quoteBareScalars = (yaml: string): string =>
  yaml
    .split(/\r?\n/)
    .map((line) => {
      const match = BARE_SCALAR_LINE_RE.exec(line);
      return match === null ? line : `${match[1]}: ${JSON.stringify(match[2]!.trim())}`;
    })
    .join("\n");

export const parseFrontmatter = (markdown: string): FrontmatterFields => {
  const match = FRONTMATTER_RE.exec(markdown);
  if (match === null) return {};
  const yaml = match[1]!;
  return parseYamlFields(yaml) ?? parseYamlFields(quoteBareScalars(yaml)) ?? {};
};

export const frontmatterString = (fields: FrontmatterFields, key: string): string | undefined => {
  const value = fields[key];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
};

/** Splits a comma separated glob string without breaking brace groups such as `src/{a,b}/**`. */
export const splitGlobList = (value: string): ReadonlyArray<string> => {
  const items: string[] = [];
  let depth = 0;
  let current = "";
  for (const char of value) {
    if (char === "{") depth += 1;
    if (char === "}") depth = Math.max(0, depth - 1);
    if (char === "," && depth === 0) {
      items.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  items.push(current);
  return items.map((item) => item.trim()).filter((item) => item.length > 0);
};

export const frontmatterList = (fields: FrontmatterFields, key: string): ReadonlyArray<string> => {
  const value = fields[key];
  if (typeof value === "string") return splitGlobList(value);
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
};

export const frontmatterBoolean = (fields: FrontmatterFields, key: string): boolean | undefined => {
  const value = fields[key];
  if (typeof value === "boolean") return value;
  const text = frontmatterString(fields, key)?.toLowerCase();
  if (text === "true") return true;
  return text === "false" ? false : undefined;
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
