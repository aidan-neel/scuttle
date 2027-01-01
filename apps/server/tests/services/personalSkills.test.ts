import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { ScuttleSkill } from "@scuttle/contracts";
import {
  loadSkillCatalog,
  MAX_SKILL_FILE_BYTES,
  scanPersonalSkillRoot,
} from "../../src/services/skills/personalSkills.ts";
import { useTempDirs } from "../support/tempDirs.ts";
import { CAN_LINK_FILES, linkDir } from "../support/platform.ts";

const writeSkill = (root: string, id: string, content: string) => {
  NodeFS.mkdirSync(NodePath.join(root, id), { recursive: true });
  NodeFS.writeFileSync(NodePath.join(root, id, "SKILL.md"), content);
};

const skillMd = (name: string, description: string) =>
  `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n`;

const bundledSkill = (id: string): ScuttleSkill => ({
  id,
  command: `/scuttle:${id}`,
  name: id,
  description: `Bundled ${id}`,
  path: `/bundle/skills/${id}/SKILL.md`,
  source: "vendored",
  hidden: false,
});

describe("personal skill discovery", () => {
  const temp = useTempDirs();

  it("loads each folder with a valid SKILL.md as a personal /scuttle: skill", () => {
    const root = temp.make("scuttle-personal-");
    writeSkill(root, "deploy", skillMd("deploy", "Ship the app: build, then push."));
    writeSkill(
      root,
      "secret-step",
      "---\nname: secret-step\ndescription: Slash only\ndisable-model-invocation: true\n---\n",
    );
    NodeFS.writeFileSync(NodePath.join(root, "README.md"), "not a skill");

    const scan = scanPersonalSkillRoot(root, { missingIsError: true });

    expect(scan.errors).toEqual([]);
    expect(scan.skills).toEqual([
      {
        id: "deploy",
        command: "/scuttle:deploy",
        name: "deploy",
        description: "Ship the app: build, then push.",
        path: NodePath.join(NodeFS.realpathSync(root), "deploy", "SKILL.md"),
        source: "personal",
        hidden: false,
      },
      expect.objectContaining({ id: "secret-step", hidden: true }),
    ]);
  });

  it("treats a missing personal folder as empty but reports a missing extra folder", () => {
    const missing = NodePath.join(temp.make("scuttle-personal-"), "nope");

    expect(scanPersonalSkillRoot(missing, { missingIsError: false }).errors).toEqual([]);
    expect(scanPersonalSkillRoot(missing, { missingIsError: true }).errors).toEqual([
      { path: missing, reason: "The folder does not exist." },
    ]);
  });

  it("reports invalid skills with their path and skips them", () => {
    const root = temp.make("scuttle-personal-");
    writeSkill(root, "good", skillMd("good", "Works."));
    writeSkill(root, "no-frontmatter", "# Just a body\n");
    writeSkill(root, "no-description", "---\nname: no-description\n---\n");
    writeSkill(root, "Bad_Name", skillMd("bad", "Underscore in the folder."));
    writeSkill(root, "huge", `${skillMd("huge", "Too big.")}${"x".repeat(MAX_SKILL_FILE_BYTES)}`);
    NodeFS.mkdirSync(NodePath.join(root, "empty"));

    const scan = scanPersonalSkillRoot(root, { missingIsError: true });
    const real = NodeFS.realpathSync(root);

    expect(scan.skills.map((skill) => skill.id)).toEqual(["good"]);
    expect(scan.errors.map((error) => error.path).toSorted()).toEqual(
      [
        NodePath.join(root, "Bad_Name"),
        NodePath.join(root, "empty"),
        NodePath.join(real, "huge", "SKILL.md"),
        NodePath.join(real, "no-description", "SKILL.md"),
        NodePath.join(real, "no-frontmatter", "SKILL.md"),
      ].toSorted(),
    );
    expect(scan.errors.every((error) => error.reason.length > 0)).toBe(true);
  });

  it("refuses skill folders that symlink outside the root and follows ones inside it", () => {
    const root = temp.make("scuttle-personal-");
    const outside = temp.make("scuttle-outside-");
    writeSkill(outside, "escape", skillMd("escape", "Lives elsewhere."));
    linkDir(NodePath.join(outside, "escape"), NodePath.join(root, "escape"));
    writeSkill(root, "inner", skillMd("inner", "Stays inside."));
    linkDir(NodePath.join(root, "inner"), NodePath.join(root, "inner-alias"));

    const scan = scanPersonalSkillRoot(root, { missingIsError: true });

    expect(scan.skills.map((skill) => skill.id)).toEqual(["inner", "inner-alias"]);
    expect(scan.errors).toHaveLength(1);
    expect(scan.errors[0]!.path).toBe(NodePath.join(root, "escape"));
    expect(scan.errors[0]!.reason).toContain("outside");
  });

  it.skipIf(!CAN_LINK_FILES)("refuses SKILL.md files that symlink outside the root", () => {
    const root = temp.make("scuttle-personal-");
    const outside = temp.make("scuttle-outside-");
    writeSkill(outside, "file-target", skillMd("file-target", "Linked file."));
    NodeFS.mkdirSync(NodePath.join(root, "linked-file"));
    NodeFS.symlinkSync(
      NodePath.join(outside, "file-target", "SKILL.md"),
      NodePath.join(root, "linked-file", "SKILL.md"),
    );

    const scan = scanPersonalSkillRoot(root, { missingIsError: true });

    expect(scan.skills).toEqual([]);
    expect(scan.errors).toHaveLength(1);
    expect(scan.errors[0]!.reason).toContain("outside");
  });
});

const NO_EXTERNAL_SKILLS = { skills: [], errors: [] };

describe("skill catalog merge", () => {
  const temp = useTempDirs();

  it("lets a personal skill override the bundled skill with the same id", () => {
    const personalDir = temp.make("scuttle-personal-");
    writeSkill(personalDir, "go", skillMd("go", "My own go."));

    const catalog = loadSkillCatalog({
      bundled: [bundledSkill("design"), bundledSkill("go")],
      external: NO_EXTERNAL_SKILLS,
      personalDir,
      extraDirs: [],
    });

    expect(catalog.skills.map((skill) => [skill.id, skill.source])).toEqual([
      ["design", "vendored"],
      ["go", "personal"],
    ]);
    expect(catalog.skills[1]).toMatchObject({ overridesBuiltIn: true, description: "My own go." });
  });

  it("keeps the first personal root on a clash and reports the later copy", () => {
    const personalDir = temp.make("scuttle-personal-");
    const extra = temp.make("scuttle-extra-");
    writeSkill(personalDir, "review", skillMd("review", "Mine."));
    writeSkill(extra, "review", skillMd("review", "From the extra folder."));
    writeSkill(extra, "notes", skillMd("notes", "Only in extra."));

    const catalog = loadSkillCatalog({
      bundled: [],
      external: NO_EXTERNAL_SKILLS,
      personalDir,
      extraDirs: [extra, personalDir],
    });

    expect(catalog.skills.map((skill) => [skill.id, skill.description])).toEqual([
      ["notes", "Only in extra."],
      ["review", "Mine."],
    ]);
    expect(catalog.errors).toEqual([
      {
        path: NodePath.join(NodeFS.realpathSync(extra), "review", "SKILL.md"),
        reason: expect.stringContaining("already loads from"),
      },
    ]);
  });
});
