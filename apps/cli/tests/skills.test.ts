import { describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { EmbeddedSkillFile } from "../src/embedded.ts";
import { installSkills } from "../src/skills.ts";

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
  test("unpacks skills under <stateDir>/astack/skills and keeps the executable bit", () => {
    const { stateDir, skills } = embedded();
    const root = installSkills(stateDir, skills, "v1");

    expect(root).toBe(join(stateDir, "astack"));
    expect(readFileSync(join(stateDir, "astack/skills/go/SKILL.md"), "utf8")).toBe("# Go\n");
    expect(statSync(join(stateDir, "astack/skills/go/scripts/audit.sh")).mode & 0o111).not.toBe(0);
    expect(statSync(join(stateDir, "astack/skills/go/SKILL.md")).mode & 0o111).toBe(0);
    expect(readdirSync(stateDir)).toEqual(["astack"]);
  });

  test("leaves a current copy alone and replaces one from another build", () => {
    const { stateDir, skills } = embedded();
    const skillFile = join(stateDir, "astack/skills/go/SKILL.md");

    installSkills(stateDir, skills, "v1");
    writeFileSync(skillFile, "edited");
    installSkills(stateDir, skills, "v1");

    expect(readFileSync(skillFile, "utf8")).toBe("edited");

    installSkills(stateDir, skills, "v2");

    expect(readFileSync(skillFile, "utf8")).toBe("# Go\n");
    expect(readdirSync(stateDir)).toEqual(["astack"]);
  });

  test("returns no skills root when the build embeds none", () => {
    const { stateDir } = embedded();

    expect(installSkills(stateDir, [], "")).toBeUndefined();
  });
});
