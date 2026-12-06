// scripts/compile.ts replaces this module with the built web app and skills when it compiles the binary.
export interface EmbeddedSkillFile {
  path: string;
  file: string;
  executable: boolean;
}

export const embeddedWebAssets: ReadonlyMap<string, string> = new Map();

export const embeddedSkills: readonly EmbeddedSkillFile[] = [];

export const embeddedSkillsId = "";
