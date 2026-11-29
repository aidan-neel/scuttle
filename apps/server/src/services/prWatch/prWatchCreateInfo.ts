import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { ForgeKind, PrSnapshot, PrWatchUntil } from "@scuttle/contracts";

export const hasCiConfig = (cwd: string, forge: ForgeKind): boolean => {
  if (forge === "gitlab") return NodeFS.existsSync(NodePath.join(cwd, ".gitlab-ci.yml"));
  const workflows = NodePath.join(cwd, ".github", "workflows");
  return (
    NodeFS.existsSync(workflows) &&
    NodeFS.readdirSync(workflows).some((name) => /\.ya?ml$/.test(name))
  );
};

export const unreachableChecksWarning = (input: {
  readonly until: PrWatchUntil;
  readonly snapshot: PrSnapshot;
  readonly ciConfigured: boolean;
}): string | undefined =>
  input.until === "checks" &&
  input.snapshot.state === "open" &&
  input.snapshot.checks.length === 0 &&
  !input.ciConfigured
    ? 'This PR has no checks and the repository has no CI config, so `until: "checks"` may never settle. Use `until: "merged"` unless an external CI service reports checks.'
    : undefined;
