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
    standards: { file: ".claude/CLAUDE.md", provider: "claude" },
  },
  {
    id: "codex",
    name: "Codex",
    detectDirs: [".codex"],
    skillsDir: SHARED_SKILLS_DIR,
    standards: { file: ".codex/AGENTS.md", provider: "codex" },
  },
  {
    id: "antigravity",
    name: "Antigravity",
    detectDirs: [".gemini"],
    skillsDir: ".gemini/config/skills",
    standards: { file: ".gemini/GEMINI.md", provider: "antigravity" },
  },
  {
    id: "muse",
    name: "Muse Code",
    detectDirs: [".config/muse", ".local/share/muse"],
    skillsDir: SHARED_SKILLS_DIR,
    standards: { file: ".config/muse/AGENTS.md", provider: "muse" },
  },
  {
    id: "opencode",
    name: "OpenCode",
    detectDirs: [".config/opencode"],
    skillsDir: SHARED_SKILLS_DIR,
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
