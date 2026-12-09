import type { ProviderKind } from "@scuttle/contracts";
import { formatRepoContext, REPO_CONTEXT_WITHDRAWN } from "../contextScan/formatRepoContext.ts";
import type { RepoContextSnapshot } from "../contextScan/snapshot.ts";
import { hashContext } from "./turnContextItems.ts";

export const EMPTY_REPO_HASH = "empty";

const REPO_MARKER = "#repo:";

export const composeContextHash = (base: string, repoHash: string | null): string =>
  repoHash === null ? base : `${base}${REPO_MARKER}${repoHash}`;

export const storedRepoHash = (stored: string | null): string | null => {
  const index = stored?.indexOf(REPO_MARKER) ?? -1;
  return stored === null || index < 0 ? null : stored.slice(index + REPO_MARKER.length);
};

export interface RepoDelivery {
  readonly sections: ReadonlyArray<string>;
  readonly withdrawal: ReadonlyArray<string>;
  readonly hash: string | null;
}

/**
 * Decides what repo context a turn carries. No scan keeps the stored state untouched. A scan
 * that found nothing, after the session loaded rules, records "empty" and withdraws them.
 */
export const planRepoDelivery = (input: {
  readonly snapshot: RepoContextSnapshot | undefined;
  readonly providerKind: ProviderKind;
  readonly storedHash: string | null;
  readonly isFreshProviderSession: boolean;
}): RepoDelivery => {
  const previous = storedRepoHash(input.storedHash);
  if (input.snapshot === undefined) return { sections: [], withdrawal: [], hash: previous };
  const sections = formatRepoContext(input.snapshot, input.providerKind);
  if (sections.length > 0) {
    return { sections, withdrawal: [], hash: hashContext(sections.join("\n")) };
  }
  const hadRules = previous !== null && previous !== EMPTY_REPO_HASH;
  return {
    sections: [],
    withdrawal: hadRules && !input.isFreshProviderSession ? [REPO_CONTEXT_WITHDRAWN] : [],
    hash: previous === null ? null : EMPTY_REPO_HASH,
  };
};
