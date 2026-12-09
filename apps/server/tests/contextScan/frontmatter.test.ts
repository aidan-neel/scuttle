import { describe, expect, it } from "bun:test";
import {
  frontmatterBoolean,
  frontmatterList,
  frontmatterString,
  parseFrontmatter,
  parseSkillFrontmatter,
  splitGlobList,
} from "../../src/services/contextScan/frontmatter.ts";

const doc = (yaml: string) => `---\n${yaml}\n---\nbody`;

describe("parseFrontmatter", () => {
  it("keeps a comma inside a quoted flow list item", () => {
    const fields = parseFrontmatter(doc('globs: ["src/{a,b}/**", "docs/*.md"]'));
    expect(frontmatterList(fields, "globs")).toEqual(["src/{a,b}/**", "docs/*.md"]);
  });

  it("keeps a comma inside a quoted block list item", () => {
    const fields = parseFrontmatter(doc("paths:\n  - 'a,b.md'\n  - \"c.md\""));
    expect(frontmatterList(fields, "paths")).toEqual(["a,b.md", "c.md"]);
  });

  it("reads an unquoted cursor glob list that starts with an asterisk", () => {
    const fields = parseFrontmatter(doc("globs: **/*.ts, **/*.tsx\nalwaysApply: true"));
    expect(frontmatterList(fields, "globs")).toEqual(["**/*.ts", "**/*.tsx"]);
    expect(frontmatterBoolean(fields, "alwaysApply")).toBe(true);
  });

  it("splits a comma separated glob string without breaking brace groups", () => {
    expect(splitGlobList("src/{a,b}/**, docs/*.md,")).toEqual(["src/{a,b}/**", "docs/*.md"]);
  });

  it("reads a description that contains a colon", () => {
    const fields = parseFrontmatter(doc("name: Deploy\ndescription: Ship it: carefully"));
    expect(frontmatterString(fields, "description")).toBe("Ship it: carefully");
  });

  it("reads a folded block scalar description", () => {
    const fields = parseFrontmatter(doc("description: >\n  first\n  second"));
    expect(frontmatterString(fields, "description")).toBe("first second");
  });

  it("returns no fields for broken YAML, a missing block, or a non-mapping document", () => {
    expect(parseFrontmatter(doc("key: [unclosed\n  - x: : :"))).toEqual({});
    expect(parseFrontmatter("no frontmatter here")).toEqual({});
    expect(parseFrontmatter(doc("- just\n- a list"))).toEqual({});
  });

  it("ignores values of the wrong type instead of casting them", () => {
    const fields = parseFrontmatter(doc("name: 12\nglobs: 7\nalwaysApply: maybe"));
    expect(frontmatterString(fields, "name")).toBeUndefined();
    expect(frontmatterList(fields, "globs")).toEqual([]);
    expect(frontmatterBoolean(fields, "alwaysApply")).toBeUndefined();
  });
});

describe("parseSkillFrontmatter", () => {
  it("falls back to the id and an empty description", () => {
    expect(parseSkillFrontmatter("plain", "deploy")).toEqual({
      name: "deploy",
      description: "",
      hidden: false,
    });
  });

  it("reads the hidden flag from disable-model-invocation", () => {
    const meta = parseSkillFrontmatter(doc("name: Go\ndisable-model-invocation: true"), "go");
    expect(meta).toEqual({ name: "Go", description: "", hidden: true });
  });
});
