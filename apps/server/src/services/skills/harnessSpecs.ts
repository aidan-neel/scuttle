import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { ModelInstructionsProvider } from "@scuttle/contracts";

interface StandardsTarget {
  /** The instruction file the harness loads for every project, relative to the home folder. */
  readonly file: string;
  /** Null for harnesses without model instructions of their own. */
  readonly provider: ModelInstructionsProvider | null;
}

export interface HarnessSpec {
  readonly id: string;
  readonly name: string;
  /** The harness counts as installed when any of these exists. Relative to the home folder. */
  readonly detectDirs: ReadonlyArray<string>;
  readonly skillsDir: string;
  /** Additional locations to read, never destinations for outbound sync. */
  readonly readSkillsFrom?: ReadonlyArray<string>;
  readonly configEnv?: string;
  /** Null when the harness has no global instruction file Scuttle can write. */
  readonly standards: StandardsTarget | null;
}

const SHARED_SKILLS_DIR = ".agents/skills";

export const HARNESS_SPECS: ReadonlyArray<HarnessSpec> = [
  {
    id: "claude",
    name: "Claude Code",
    detectDirs: [".claude"],
    skillsDir: ".claude/skills",
    configEnv: "CLAUDE_CONFIG_DIR",
    standards: { file: ".claude/CLAUDE.md", provider: "claude" },
  },
  {
    id: "codex",
    name: "Codex",
    detectDirs: [".codex"],
    skillsDir: SHARED_SKILLS_DIR,
    configEnv: "CODEX_HOME",
    standards: { file: ".codex/AGENTS.md", provider: "codex" },
  },
  {
    id: "antigravity",
    name: "Antigravity",
    detectDirs: [".gemini"],
    skillsDir: ".gemini/config/skills",
    readSkillsFrom: [".gemini/antigravity/skills", ".gemini/antigravity-cli/skills"],
    configEnv: "GEMINI_HOME",
    standards: { file: ".gemini/GEMINI.md", provider: "antigravity" },
  },
  {
    id: "muse",
    name: "Muse Code",
    detectDirs: [".config/muse", ".local/share/muse"],
    skillsDir: SHARED_SKILLS_DIR,
    readSkillsFrom: [".muse/skills"],
    standards: { file: ".config/muse/AGENTS.md", provider: "muse" },
  },
  {
    id: "opencode",
    name: "OpenCode",
    detectDirs: [".config/opencode"],
    skillsDir: SHARED_SKILLS_DIR,
    readSkillsFrom: [".opencode/skills"],
    configEnv: "OPENCODE_CONFIG_DIR",
    standards: { file: ".config/opencode/AGENTS.md", provider: "opencode" },
  },
  {
    id: "devin",
    name: "Devin",
    detectDirs: [".config/devin"],
    skillsDir: SHARED_SKILLS_DIR,
    standards: { file: ".config/devin/AGENTS.md", provider: null },
  },
  {
    id: "mistral-vibe",
    name: "Mistral Vibe",
    detectDirs: [".vibe"],
    skillsDir: ".vibe/skills",
    configEnv: "VIBE_HOME",
    standards: null,
  },
  {
    id: "cursor",
    name: "Cursor",
    detectDirs: [".cursor"],
    skillsDir: SHARED_SKILLS_DIR,
    standards: null,
  },
];

export const isHarnessInstalled = (spec: HarnessSpec, homeDir: string): boolean =>
  spec.detectDirs.some((dir) => NodeFS.existsSync(NodePath.join(homeDir, dir)));

export const harnessSkillDirs = (
  home: string,
  env: Readonly<Record<string, string | undefined>>,
): ReadonlyArray<string> => {
  const dirs = new Set([NodePath.join(home, SHARED_SKILLS_DIR)]);
  const configured = (key: string) => {
    const value = env[key]?.trim();
    if (!value) return null;
    if (/^~[/\\]/.test(value)) return NodePath.join(home, value.slice(2));
    return NodePath.isAbsolute(value) ? value : null;
  };
  const xdg = configured("XDG_CONFIG_HOME");
  for (const spec of HARNESS_SPECS) {
    const config = spec.configEnv && configured(spec.configEnv);
    if (config) dirs.add(NodePath.join(config, "skills"));
    dirs.add(NodePath.join(home, spec.skillsDir));
    for (const dir of spec.detectDirs) {
      if (xdg && dir.startsWith(".config/")) {
        dirs.add(NodePath.join(xdg, dir.slice(".config/".length), "skills"));
      }
      dirs.add(NodePath.join(home, dir, "skills"));
    }
    for (const dir of spec.readSkillsFrom ?? []) dirs.add(NodePath.join(home, dir));
  }
  return [...dirs];
};
