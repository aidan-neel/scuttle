import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { HarnessSyncState } from "@scuttle/contracts";
import { HARNESS_SPECS } from "./harnessSpecs.ts";
import { validateSkillId } from "./skillsHubBundle.ts";

/** A skill folder every harness should link to. */
export interface HarnessSkill {
  readonly id: string;
  readonly source: string;
}

const realpathOrSelf = (path: string): string => {
  try {
    return NodeFS.realpathSync(path);
  } catch {
    return path;
  }
};

const listPersonalSkills = (personalDir: string): ReadonlyArray<HarnessSkill> => {
  if (!NodeFS.existsSync(personalDir)) return [];
  const root = realpathOrSelf(personalDir);

  return NodeFS.readdirSync(root)
    .filter((name) => !name.startsWith(".") && validateSkillId(name) !== null)
    .filter((name) => NodeFS.existsSync(NodePath.join(root, name, "SKILL.md")))
    .map((id) => ({ id, source: NodePath.join(root, id) }));
};

/** Personal skills plus the Git and agent installs no personal copy replaces. */
export const collectHarnessSkills = (
  personalDir: string,
  external: ReadonlyArray<HarnessSkill>,
): ReadonlyArray<HarnessSkill> => {
  const personal = listPersonalSkills(personalDir);
  const personalIds = new Set(personal.map((skill) => skill.id.toLowerCase()));
  const installed = external
    .filter((skill) => !personalIds.has(skill.id.toLowerCase()))
    .filter((skill) => NodeFS.existsSync(NodePath.join(skill.source, "SKILL.md")))
    .map((skill) => ({ ...skill, source: realpathOrSelf(skill.source) }));

  return [...personal, ...installed].toSorted((a, b) => a.id.localeCompare(b.id));
};

export type HarnessSkillsState = Pick<
  HarnessSyncState,
  "status" | "linkedCount" | "conflictDetail"
>;

export const inspectHarnessSkills = (
  skillsPath: string,
  skills: ReadonlyArray<HarnessSkill>,
): HarnessSkillsState => {
  let linkedCount = 0;
  let missingCount = 0;
  let conflictPath: string | null = null;
  for (const { id, source } of skills) {
    const dest = NodePath.join(skillsPath, id);
    if (!NodeFS.existsSync(dest)) missingCount += 1;
    else if (realpathOrSelf(dest) === source) linkedCount += 1;
    else conflictPath ??= dest;
  }

  if (conflictPath !== null) {
    return {
      status: "conflict",
      linkedCount,
      conflictDetail: `${conflictPath} differs from your hub copy`,
    };
  }
  return { status: missingCount > 0 ? "behind" : "synced", linkedCount };
};

export const linkHarnessSkills = (
  skillsPath: string,
  skills: ReadonlyArray<HarnessSkill>,
): void => {
  NodeFS.mkdirSync(skillsPath, { recursive: true });
  for (const { id, source } of skills) {
    const dest = NodePath.join(skillsPath, id);
    if (NodePath.relative(source, dest) === "" || NodeFS.existsSync(dest)) continue;
    try {
      // "junction" matters only on Windows, where a plain folder symlink needs admin rights.
      NodeFS.symlinkSync(source, dest, "junction");
    } catch {
      // Leave existing or unwritable entries intact; inspection will surface them.
    }
  }
};

const isLinkTo = (path: string, source: string): boolean => {
  const stat = NodeFS.lstatSync(path, { throwIfNoEntry: false });
  return stat?.isSymbolicLink() === true && realpathOrSelf(path) === realpathOrSelf(source);
};

/** Removes the links harnesses hold to `source`. Call it while `source` still exists. */
export const unlinkHarnessSkill = (input: {
  readonly id: string;
  readonly source: string;
  readonly homeDir: string;
}): void => {
  const skillsDirs = new Set(HARNESS_SPECS.map((spec) => spec.skillsDir));
  for (const skillsDir of skillsDirs) {
    const link = NodePath.join(input.homeDir, skillsDir, input.id);
    if (isLinkTo(link, input.source)) NodeFS.unlinkSync(link);
  }
};
