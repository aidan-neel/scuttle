import { charsToTokens, type ProviderKind } from "@scuttle/contracts";
import type { SectionTokens } from "../contextBudgetTelemetry.ts";
import {
  autoloadedRuleTokens,
  formatRepoContextParts,
  REPO_CONTEXT_WITHDRAWN,
  REPO_RULES_WITHDRAWN,
} from "../contextScan/formatRepoContext.ts";
import type { RepoContextSnapshot } from "../contextScan/snapshot.ts";
import { hashContext } from "./turnContextItems.ts";

export const EMPTY_REPO_HASH = "empty";

const REPO_MARKER = "#repo:";

const RULES_PREFIX = "r:";

const SKILLS_PREFIX = "|s:";

export const composeContextHash = (base: string, repoHash: string | null): string =>
  repoHash === null ? base : `${base}${REPO_MARKER}${repoHash}`;

export const storedRepoHash = (stored: string | null): string | null => {
  const index = stored?.indexOf(REPO_MARKER) ?? -1;
  return stored === null || index < 0 ? null : stored.slice(index + REPO_MARKER.length);
};

/** A stored hash from before rules and skills were hashed apart counts as rules when it is not empty. */
const hadRules = (previous: string | null): boolean => {
  if (previous === null || previous === EMPTY_REPO_HASH) return false;
  if (!previous.startsWith(RULES_PREFIX)) return true;
  const rulesHash = previous.slice(RULES_PREFIX.length, previous.indexOf(SKILLS_PREFIX));
  return rulesHash !== EMPTY_REPO_HASH;
};

const encodeRepoHash = (parts: { readonly rules: string; readonly skills: string }): string => {
  const hashOf = (section: string) => (section.length > 0 ? hashContext(section) : EMPTY_REPO_HASH);
  return `${RULES_PREFIX}${hashOf(parts.rules)}${SKILLS_PREFIX}${hashOf(parts.skills)}`;
};

export interface RepoDelivery {
  readonly sections: ReadonlyArray<string>;
  readonly withdrawal: ReadonlyArray<string>;
  readonly hash: string | null;
  /** What the repo context weighs in the window, whether or not this turn re-sends it. */
  readonly tokens: { readonly rules: number; readonly skills: number };
}

const NO_REPO_TOKENS = { rules: 0, skills: 0 } as const;

export const addRepoTokens = (base: SectionTokens, repo: RepoDelivery): SectionTokens => ({
  ...base,
  rules: base.rules + repo.tokens.rules,
  skills: base.skills + repo.tokens.skills,
});

const withdrawalFor = (parts: { readonly rules: string; readonly skills: string }): string =>
  parts.skills.length > 0 ? REPO_RULES_WITHDRAWN : REPO_CONTEXT_WITHDRAWN;

/**
 * Decides what repo context a turn carries. No scan, or a scan the deadline cut short, keeps the
 * stored state untouched and never withdraws anything. A scan
 * with no rules, after the session loaded rules, withdraws them even when repo skills remain.
 * The stored hash keeps the rules and skills hashes apart so that loss is visible.
 */
export const planRepoDelivery = (input: {
  readonly snapshot: RepoContextSnapshot | undefined;
  readonly providerKind: ProviderKind;
  readonly storedHash: string | null;
  readonly isFreshProviderSession: boolean;
}): RepoDelivery => {
  const previous = input.isFreshProviderSession ? null : storedRepoHash(input.storedHash);
  if (input.snapshot === undefined || input.snapshot.incomplete) {
    return { sections: [], withdrawal: [], hash: previous, tokens: NO_REPO_TOKENS };
  }
  const parts = formatRepoContextParts(input.snapshot, input.providerKind);
  const sections = [parts.rules, parts.skills].filter((section) => section.length > 0);
  const withdraw = parts.rules.length === 0 && hadRules(previous) && !input.isFreshProviderSession;
  const withdrawal = withdraw ? [withdrawalFor(parts)] : [];
  if (
    !withdraw &&
    !parts.skills &&
    previous?.includes(SKILLS_PREFIX) &&
    !previous.endsWith(SKILLS_PREFIX + EMPTY_REPO_HASH)
  ) {
    withdrawal.push(
      "<scuttle_repo_skills>Previously loaded repository skills no longer apply.</scuttle_repo_skills>",
    );
  }
  if (sections.length === 0) {
    const hash = previous === null ? null : EMPTY_REPO_HASH;
    return { sections: [], withdrawal, hash, tokens: NO_REPO_TOKENS };
  }
  const tokens = {
    rules:
      charsToTokens(parts.rules.length) + autoloadedRuleTokens(input.snapshot, input.providerKind),
    skills: charsToTokens(parts.skills.length),
  };
  return { sections, withdrawal, hash: encodeRepoHash(parts), tokens };
};
