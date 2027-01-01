import type {
  ExternalSkill,
  HarnessSyncState,
  ModelInstructions,
  ModelInstructionsProvider,
  ScuttleSkill,
  SkillsHubStatus,
} from "@scuttle/contracts";

export const makeSkill = (id: string, overrides: Partial<ScuttleSkill> = {}): ScuttleSkill => ({
  id,
  command: `/scuttle:${id}`,
  name: id,
  description: `${id} description`,
  path: `/skills/${id}/SKILL.md`,
  source: "personal",
  hidden: false,
  ...overrides,
});

export const makeExternalSkill = (
  id: string,
  overrides: Partial<ExternalSkill> = {},
): ExternalSkill => ({
  id,
  repoUrl: `https://github.com/acme/${id}.git`,
  branch: "main",
  activation: "slash",
  autoUpdate: true,
  checkIntervalHours: 24,
  pinnedCommit: null,
  commit: "1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  path: `/external/${id}`,
  lastCheckedAt: null,
  state: { kind: "current" },
  ...overrides,
});

export const makeHarness = (
  id: string,
  name: string,
  overrides: Partial<HarnessSyncState> = {},
): HarnessSyncState => ({
  id,
  name,
  path: `/home/me/.${id}/skills`,
  status: "synced",
  linkedCount: 2,
  standards: { kind: "off", path: `/home/me/.${id}/RULES.md`, hasAstackBlock: false },
  ...overrides,
});

export const makeHubStatus = (overrides: Partial<SkillsHubStatus> = {}): SkillsHubStatus => ({
  config: { mode: "local-hub", hubUrl: "", repoUrl: "", branch: "main", autoSync: true },
  revision: "r1",
  lastSyncedAt: null,
  personalDir: "/data/skills",
  personalSkillCount: 1,
  totalSkillCount: 3,
  localEdits: [],
  standardsSync: false,
  harnesses: [],
  environments: [],
  lastError: null,
  ...overrides,
});

export const makeProfile = (
  provider: ModelInstructionsProvider,
  overrides: Partial<ModelInstructions> = {},
): ModelInstructions => ({
  provider,
  content: `${provider} starter`,
  starter: `${provider} starter`,
  customized: false,
  enabled: false,
  updatedAt: null,
  ...overrides,
});
