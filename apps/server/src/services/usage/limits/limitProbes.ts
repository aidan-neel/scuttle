import type { ProviderKind } from "@scuttle/contracts";
import { probeAntigravityLimits } from "./antigravityLimits.ts";
import { probeClaudeLimits } from "./claudeLimits.ts";
import { probeCodexLimits } from "./codexLimits.ts";
import { probeGrokLimits } from "./grokLimits.ts";
import type { LimitProbe } from "./limitWindows.ts";

export type LimitProbes = Partial<Record<ProviderKind, LimitProbe>>;

export const DEFAULT_LIMIT_PROBES: LimitProbes = {
  claude: probeClaudeLimits,
  codex: probeCodexLimits,
  antigravity: probeAntigravityLimits,
  cursor: probeGrokLimits,
};
