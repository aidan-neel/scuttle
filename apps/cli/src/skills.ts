import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import type { EmbeddedSkillFile } from "./embedded.ts";

const ID_FILE = ".embedded-id";

/** Unpacks the skills to <stateDir>/astack/skills unless that copy is current. Returns the skills root. */
export function installSkills(
  stateDir: string,
  skills: readonly EmbeddedSkillFile[],
  skillsId: string,
): string | undefined {
  if (skills.length === 0) return undefined;

  const root = join(stateDir, "astack");

  if (readInstalledId(root) === skillsId) return root;

  const staging = `${root}.${crypto.randomUUID()}.tmp`;

  try {
    for (const skill of skills) {
      const target = join(staging, "skills", skill.path);

      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, readFileSync(skill.file), { mode: skill.executable ? 0o755 : 0o644 });
    }

    writeFileSync(join(staging, ID_FILE), skillsId);
    rmSync(root, { recursive: true, force: true });
    renameSync(staging, root);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }

  return root;
}

function readInstalledId(root: string): string | null {
  try {
    return readFileSync(join(root, ID_FILE), "utf8");
  } catch {
    return null;
  }
}
