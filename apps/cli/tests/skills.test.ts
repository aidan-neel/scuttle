import { describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { EmbeddedSkillFile } from "../src/embedded.ts";
import { installSkills } from "../src/skills.ts";
import { HAS_FILE_MODES } from "./fileMode.ts";

function embedded(): { stateDir: string; skills: EmbeddedSkillFile[] } {
  const dir = mkdtempSync(join(tmpdir(), "scuttle-skills-test-"));

  writeFileSync(join(dir, "skill.md"), "# Go\n");
  writeFileSync(join(dir, "audit.sh"), "#!/bin/sh\n");

  return {
    stateDir: join(dir, "state"),
    skills: [
      { path: "go/SKILL.md", file: join(dir, "skill.md"), executable: false },
      { path: "go/scripts/audit.sh", file: join(dir, "audit.sh"), executable: true },
    ],
  };
}

describe("installSkills", () => {
  test("unpacks skills under <stateDir>/embedded-astack/skills and keeps the executable bit", () => {
    const { stateDir, skills } = embedded();
    const root = installSkills(stateDir, skills, "v1");

    expect(root).toBe(join(stateDir, "embedded-astack"));
    expect(readFileSync(join(stateDir, "embedded-astack/skills/go/SKILL.md"), "utf8")).toBe(
      "# Go\n",
    );
    if (HAS_FILE_MODES) {
      expect(
        statSync(join(stateDir, "embedded-astack/skills/go/scripts/audit.sh")).mode & 0o111,
      ).not.toBe(0);
      expect(statSync(join(stateDir, "embedded-astack/skills/go/SKILL.md")).mode & 0o111).toBe(0);
    }
    expect(readdirSync(stateDir)).toEqual(["embedded-astack"]);
  });

  test("leaves a current copy alone and replaces one from another build", () => {
    const { stateDir, skills } = embedded();
    const skillFile = join(stateDir, "embedded-astack/skills/go/SKILL.md");

    installSkills(stateDir, skills, "v1");
    writeFileSync(skillFile, "edited");
    installSkills(stateDir, skills, "v1");

    expect(readFileSync(skillFile, "utf8")).toBe("edited");

    installSkills(stateDir, skills, "v2");

    expect(readFileSync(skillFile, "utf8")).toBe("# Go\n");
    expect(readdirSync(stateDir)).toEqual(["embedded-astack"]);
  });

  test("never deletes an astack folder it did not create", () => {
    const { stateDir, skills } = embedded();
    const notes = join(stateDir, "astack", "my-notes.md");

    mkdirSync(join(stateDir, "astack"), { recursive: true });
    writeFileSync(notes, "mine");
    installSkills(stateDir, skills, "v1");

    expect(readFileSync(notes, "utf8")).toBe("mine");
  });

  test("returns no skills root when the build embeds none", () => {
    const { stateDir } = embedded();

    expect(installSkills(stateDir, [], "")).toBeUndefined();
  });
});
