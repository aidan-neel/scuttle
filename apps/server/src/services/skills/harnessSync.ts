import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { HarnessSyncState } from "@scuttle/contracts";
import { validateSkillId } from "./skillsHubBundle.ts";

interface HarnessSpec {
  readonly id: string;
  readonly name: string;
  readonly detectDir: (homeDir: string) => string;
  readonly skillsDir: (homeDir: string) => string;
}

const HARNESS_SPECS: ReadonlyArray<HarnessSpec> = [
  {
    id: "claude",
    name: "Claude Code",
    detectDir: (home) => NodePath.join(home, ".claude"),
    skillsDir: (home) => NodePath.join(home, ".claude", "skills"),
  },
  {
    id: "codex",
    name: "Codex",
    detectDir: (home) => NodePath.join(home, ".codex"),
    skillsDir: (home) => NodePath.join(home, ".agents", "skills"),
  },
  {
    id: "opencode",
    name: "OpenCode",
    detectDir: (home) => NodePath.join(home, ".config", "opencode"),
    skillsDir: (home) => NodePath.join(home, ".agents", "skills"),
  },
  {
    id: "devin",
    name: "Devin",
    detectDir: (home) => NodePath.join(home, ".config", "devin"),
    skillsDir: (home) => NodePath.join(home, ".agents", "skills"),
  },
  {
    id: "mistral-vibe",
    name: "Mistral Vibe",
    detectDir: (home) => NodePath.join(home, ".vibe"),
    skillsDir: (home) => NodePath.join(home, ".vibe", "skills"),
  },
  {
    id: "antigravity",
    name: "Antigravity",
    detectDir: (home) => NodePath.join(home, ".gemini"),
    skillsDir: (home) => NodePath.join(home, ".gemini", "config", "skills"),
  },
  {
    id: "cursor",
    name: "Cursor",
    detectDir: (home) => NodePath.join(home, ".cursor"),
    skillsDir: (home) => NodePath.join(home, ".agents", "skills"),
  },
];

const listCanonicalSkillIds = (personalDir: string): ReadonlyArray<string> => {
  try {
    return NodeFS.readdirSync(personalDir, { withFileTypes: true })
      .filter((entry) => !entry.name.startsWith(".") && validateSkillId(entry.name) !== null)
      .filter((entry) => {
        const skillFile = NodePath.join(personalDir, entry.name, "SKILL.md");
        return NodeFS.existsSync(skillFile);
      })
      .map((entry) => entry.name)
      .toSorted((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
};

const safeRealpath = (target: string): string | null => {
  try {
    return NodeFS.realpathSync(target);
  } catch {
    return null;
  }
};

const inspectHarness = (
  spec: HarnessSpec,
  homeDir: string,
  personalDir: string,
  canonicalIds: ReadonlyArray<string>,
): HarnessSyncState => {
  const detectPath = spec.detectDir(homeDir);
  const skillsPath = spec.skillsDir(homeDir);
  if (!NodeFS.existsSync(detectPath)) {
    return {
      id: spec.id,
      name: spec.name,
      path: skillsPath,
      status: "not-installed",
      linkedCount: 0,
    };
  }

  let linkedCount = 0;
  let missingCount = 0;
  let conflictSkill: string | null = null;
  const realPersonal = safeRealpath(personalDir) ?? personalDir;

  for (const id of canonicalIds) {
    const dest = NodePath.join(skillsPath, id);
    const source = NodePath.join(realPersonal, id);
    if (!NodeFS.existsSync(dest)) {
      missingCount += 1;
      continue;
    }

    const realDest = safeRealpath(dest);
    if (realDest === source) {
      linkedCount += 1;
      continue;
    }

    conflictSkill ??= id;
  }

  if (conflictSkill !== null) {
    return {
      id: spec.id,
      name: spec.name,
      path: skillsPath,
      status: "conflict",
      linkedCount,
      conflictDetail: `${NodePath.join(skillsPath, conflictSkill)} differs from your hub copy`,
    };
  }

  if (missingCount > 0) {
    return {
      id: spec.id,
      name: spec.name,
      path: skillsPath,
      status: "behind",
      linkedCount,
    };
  }

  return {
    id: spec.id,
    name: spec.name,
    path: skillsPath,
    status: "synced",
    linkedCount,
  };
};

export const inspectLocalHarnesses = (
  personalDir: string,
  homeDir: string = NodeOS.homedir(),
): ReadonlyArray<HarnessSyncState> => {
  const canonicalIds = listCanonicalSkillIds(personalDir);
  const scuttleHarness: HarnessSyncState = {
    id: "scuttle",
    name: "Scuttle",
    path: personalDir,
    status: "synced",
    linkedCount: canonicalIds.length,
  };

  return [
    scuttleHarness,
    ...HARNESS_SPECS.map((spec) => inspectHarness(spec, homeDir, personalDir, canonicalIds)),
  ];
};

export const syncLocalHarnesses = (
  personalDir: string,
  homeDir: string = NodeOS.homedir(),
): { readonly harnesses: ReadonlyArray<HarnessSyncState>; readonly syncedCount: number } => {
  const canonicalIds = listCanonicalSkillIds(personalDir);
  const realPersonal = safeRealpath(personalDir) ?? personalDir;
  const touchedDirs = new Set<string>();
  let syncedCount = 0;

  for (const spec of HARNESS_SPECS) {
    const detectPath = spec.detectDir(homeDir);
    const skillsPath = spec.skillsDir(homeDir);
    if (!NodeFS.existsSync(detectPath)) continue;

    if (!touchedDirs.has(skillsPath)) {
      touchedDirs.add(skillsPath);
      NodeFS.mkdirSync(skillsPath, { recursive: true });
      for (const id of canonicalIds) {
        const dest = NodePath.join(skillsPath, id);
        const source = NodePath.join(realPersonal, id);
        if (NodeFS.existsSync(dest)) continue;
        try {
          // "junction" matters only on Windows, where a plain folder symlink needs admin rights.
          NodeFS.symlinkSync(source, dest, "junction");
        } catch {
          // Leave existing or unwritable entries intact; inspection will surface them.
        }
      }
    }
    syncedCount += 1;
  }

  return {
    harnesses: inspectLocalHarnesses(personalDir, homeDir),
    syncedCount,
  };
};
