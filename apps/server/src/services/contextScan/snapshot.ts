import type { RepoContextScanResult } from "@scuttle/contracts";

export interface RepoContextBody {
  readonly text: string;
  readonly truncated: boolean;
}

/**
 * A scan plus the leading text of each rule file, which the contract result leaves out.
 * `incomplete` marks a scan the deadline cut short, so its empty or partial lists prove nothing.
 */
export interface RepoContextSnapshot {
  readonly scan: RepoContextScanResult;
  readonly bodies: ReadonlyMap<string, RepoContextBody>;
  readonly incomplete: boolean;
}
