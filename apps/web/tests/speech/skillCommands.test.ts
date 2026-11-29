import { describe, expect, test } from "bun:test";
import type { ScuttleSkill } from "@scuttle/contracts";
import { extractInlineSkillCommand } from "@/components/home/composerEmbeds.ts";
import { promoteSpokenSkill } from "@/speech/voiceModel.ts";

const skill = (id: string, hidden = false): ScuttleSkill => ({
  id,
  command: `/scuttle:${id}`,
  name: id,
  description: `The ${id} skill`,
  path: `/skills/${id}/SKILL.md`,
  source: "vendored",
  hidden,
});

const SECRET = skill("secret", true);
const SKILLS = [skill("go"), skill("design"), skill("full-send"), SECRET];

describe("extractInlineSkillCommand", () => {
  test("promotes a bare /go followed by a space", () => {
    expect(extractInlineSkillCommand("/go ", SKILLS)).toEqual({
      skill: SKILLS[0]!,
      start: 0,
      end: 3,
    });
  });

  test("promotes $go after other text", () => {
    expect(extractInlineSkillCommand("please $go ", SKILLS)).toEqual({
      skill: SKILLS[0]!,
      start: 7,
      end: 10,
    });
  });

  test("still promotes the namespaced /scuttle:go form", () => {
    expect(extractInlineSkillCommand("/scuttle:go ", SKILLS)).toEqual({
      skill: SKILLS[0]!,
      start: 0,
      end: 11,
    });
  });

  test("leaves unknown commands, missing spaces, and mid-word slashes as text", () => {
    expect(extractInlineSkillCommand("/nope ", SKILLS)).toBeNull();
    expect(extractInlineSkillCommand("$nope ", SKILLS)).toBeNull();
    expect(extractInlineSkillCommand("/go", SKILLS)).toBeNull();
    expect(extractInlineSkillCommand("cd a/go ", SKILLS)).toBeNull();
    expect(extractInlineSkillCommand("costs $5 ", SKILLS)).toBeNull();
  });
});

describe("promoteSpokenSkill", () => {
  test('turns "slash go ..." into a skill plus the remaining request', () => {
    expect(promoteSpokenSkill("Slash go, fix the flaky test.", SKILLS, true)).toEqual({
      skill: SKILLS[0]!,
      text: "fix the flaky test.",
    });
  });

  test("matches typed prefixes and multi-word skill ids", () => {
    expect(promoteSpokenSkill("/go ship it", SKILLS, true).skill?.id).toBe("go");
    expect(promoteSpokenSkill("$design the landing page", SKILLS, true)).toEqual({
      skill: SKILLS[1]!,
      text: "the landing page",
    });
    expect(promoteSpokenSkill("slash full send this change", SKILLS, true)).toEqual({
      skill: SKILLS[2]!,
      text: "this change",
    });
  });

  test("keeps plain dictation and disabled promotion as text", () => {
    expect(promoteSpokenSkill("  go fix it  ", SKILLS, true)).toEqual({
      skill: null,
      text: "go fix it",
    });
    expect(promoteSpokenSkill("slash go fix it", SKILLS, false)).toEqual({
      skill: null,
      text: "slash go fix it",
    });
  });

  test("promotes a hidden skill when it is spoken explicitly, like typed /id", () => {
    expect(promoteSpokenSkill("slash secret now", SKILLS, true)).toEqual({
      skill: SECRET,
      text: "now",
    });
  });
});
