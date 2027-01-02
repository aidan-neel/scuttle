import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { ModelInstructionsProvider, ProviderConfig } from "@scuttle/contracts";
import { expandHomePath } from "../../providers/shadowHomes.ts";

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

const configuredPath = (value: string | undefined, home: string) => {
  const path = expandHomePath(value?.trim() ?? "", home);
  return NodePath.isAbsolute(path) ? path : null;
};

const addProfile = (dirs: Set<string>, spec: HarnessSpec, profile: string) => {
  dirs.add(NodePath.join(profile, "skills"));
  if (spec.id === "antigravity") {
    for (const dir of ["config", "antigravity", "antigravity-cli"]) {
      dirs.add(NodePath.join(profile, dir, "skills"));
    }
  }
};

const addConfiguredDirs = (
  dirs: Set<string>,
  spec: HarnessSpec,
  home: string,
  env: Readonly<Record<string, string | undefined>>,
) => {
  const config = spec.configEnv && configuredPath(env[spec.configEnv], home);
  if (config) addProfile(dirs, spec, config);
  const xdg = configuredPath(env.XDG_CONFIG_HOME, home);
  if (xdg && spec.detectDirs.includes(`.config/${spec.id}`)) {
    dirs.add(NodePath.join(xdg, spec.id, "skills"));
  }
};

/** Reading profiles must not materialize shadow homes or start provider probes. */
export const providerSkillDirs = (home: string, providers: ReadonlyArray<ProviderConfig>) => {
  const dirs = new Set<string>();
  for (const provider of providers) {
    const spec = HARNESS_SPECS.find((entry) => entry.id === provider.kind);
    if (!spec) continue;
    for (const raw of [provider.homePath, provider.shadowHomePath]) {
      const path = raw?.trim();
      if (!path) continue;
      const profile = NodePath.resolve(expandHomePath(path, home));
      addProfile(dirs, spec, profile);
      if (spec.detectDirs.includes(`.config/${spec.id}`)) {
        dirs.add(NodePath.join(profile, "config", spec.id, "skills"));
      }
      if (spec.detectDirs.includes(`.local/share/${spec.id}`)) {
        dirs.add(NodePath.join(profile, "data", spec.id, "skills"));
      }
    }
    if (provider.env) addConfiguredDirs(dirs, spec, home, provider.env);
  }
  return [...dirs];
};

export const harnessSkillDirs = (
  home: string,
  env: Readonly<Record<string, string | undefined>>,
): ReadonlyArray<string> => {
  const dirs = new Set([NodePath.join(home, SHARED_SKILLS_DIR)]);
  for (const spec of HARNESS_SPECS) {
    addConfiguredDirs(dirs, spec, home, env);
    dirs.add(NodePath.join(home, spec.skillsDir));
    for (const dir of spec.detectDirs) {
      addProfile(dirs, spec, NodePath.join(home, dir));
    }
    for (const dir of spec.readSkillsFrom ?? []) dirs.add(NodePath.join(home, dir));
  }
  return [...dirs];
};
