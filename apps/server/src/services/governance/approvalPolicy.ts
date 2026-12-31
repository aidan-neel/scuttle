import { homedir } from "node:os";
import type { PolicyDecision, PolicyLayer, PolicyRule, PolicyVerdict } from "@scuttle/contracts";
import { cloudFloor } from "./cloudRules.ts";
import { judgeExfiltration, networkAsk } from "./exfilRules.ts";
import { forgeFloor, gitFloor, trackBranch } from "./gitRules.ts";
import { ask, type InvocationRule, type PolicyContext, type PolicyMatch } from "./policyTypes.ts";
import { findRisk } from "./riskRules.ts";
import { routineCommand } from "./routineCommands.ts";
import { readShellScript, type ShellInvocation } from "./shellCommands.ts";
import { judgeTool, toolFloor, type ToolRequest } from "./toolPolicy.ts";
import { deviceFloor, wipeFloor } from "./wipeRules.ts";

export type PolicyRequest =
  | { readonly kind: "command"; readonly command: string }
  | ({ readonly kind: "tool" } & { readonly request: ToolRequest });

export interface PolicyInput {
  readonly request: PolicyRequest;
  readonly cwd: string;
  readonly branch?: string | null | undefined;
  readonly rules?: ReadonlyArray<PolicyRule> | undefined;
  readonly home?: string | undefined;
}

const SEVERITY: Record<PolicyVerdict, number> = { allow: 0, ask: 1, deny: 2 };
const FLOOR_RULES: ReadonlyArray<InvocationRule> = [
  wipeFloor,
  deviceFloor,
  gitFloor,
  forgeFloor,
  cloudFloor,
];

const globToRegExp = (pattern: string): RegExp =>
  new RegExp(
    `^${pattern
      .split("*")
      .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("[\\s\\S]*")}$`,
  );

const matchUserRule = (
  rules: ReadonlyArray<PolicyRule>,
  kind: PolicyRule["match"]["kind"],
  text: string,
): PolicyDecision | null => {
  for (const verdict of ["deny", "ask", "allow"] as const) {
    const rule = rules.find(
      (entry) =>
        entry.verdict === verdict &&
        entry.match.kind === kind &&
        globToRegExp(entry.match.pattern).test(text),
    );
    if (rule)
      return {
        verdict,
        layer: "user",
        ruleId: rule.id,
        reason: `Your rule "${rule.match.pattern}" says ${verdict}.`,
      };
  }
  return null;
};

const inLayer = (match: PolicyMatch, layer: PolicyLayer): PolicyDecision => ({ ...match, layer });

/** Floor rules use the `floor.` prefix. The rest of what a floor rule returns is a default. */
const isFloor = (match: PolicyMatch) => match.ruleId.startsWith("floor.");

const strictness = (match: PolicyMatch) => SEVERITY[match.verdict] * 2 + (isFloor(match) ? 1 : 0);

const strictest = <A extends PolicyMatch>(matches: ReadonlyArray<A>): A | null =>
  matches.reduce<A | null>(
    (worst, match) => (worst === null || strictness(match) > strictness(worst) ? match : worst),
    null,
  );

const judgeInvocation = (
  invocation: ShellInvocation,
  context: PolicyContext,
  exfiltration: PolicyMatch | undefined,
  rules: ReadonlyArray<PolicyRule>,
): PolicyDecision => {
  const matches = FLOOR_RULES.flatMap((rule) => rule(invocation, context) ?? []);
  if (exfiltration) matches.push(exfiltration);
  const floor = strictest(matches.filter(isFloor));
  if (floor?.verdict === "deny") return inLayer(floor, "floor");

  const user = matchUserRule(rules, "command", invocation.text);
  if (user?.verdict === "deny") return user;
  if (floor) return inLayer(floor, "floor");
  if (user) return user;

  const risk = findRisk(
    [invocation.text, ...invocation.redirects.map(({ target }) => target.value)].join(" "),
  );
  const builtin =
    strictest(matches) ??
    (risk ? ask("builtin.risk", `Looks like ${risk}.`) : null) ??
    networkAsk(invocation, context) ??
    routineCommand(invocation, context) ??
    ask("builtin.unknown-command", `No rule covers ${invocation.name || "this command"}.`);
  return inLayer(builtin, "builtin");
};

const judgeCommand = (
  command: string,
  context: PolicyContext,
  rules: ReadonlyArray<PolicyRule>,
): PolicyDecision => {
  const script = readShellScript(command, context);
  if (script.kind === "unreadable")
    return inLayer(ask("builtin.unreadable", script.reason), "builtin");

  const exfiltration = judgeExfiltration(script.invocations);
  let branch = context.branch;
  const decisions = script.invocations.map((invocation) => {
    const decision = judgeInvocation(
      invocation,
      { ...context, branch },
      exfiltration.get(invocation),
      rules,
    );
    branch = trackBranch(branch, invocation);
    return decision;
  });
  return (
    strictest(decisions) ??
    inLayer(ask("builtin.unknown-command", "The command is empty."), "builtin")
  );
};

/**
 * Decides one permission request. The floor always wins, then your deny, ask and allow rules,
 * then the built-in defaults. Whatever nothing covers asks.
 */
export const decidePermission = (input: PolicyInput): PolicyDecision => {
  const { request, rules = [] } = input;
  const context: PolicyContext = {
    cwd: input.cwd,
    home: input.home ?? homedir(),
    branch: input.branch ?? null,
  };
  if (request.kind === "command") return judgeCommand(request.command, context, rules);
  const user = matchUserRule(rules, "tool", request.request.tool);
  if (user?.verdict === "deny") return user;
  const floor = toolFloor(request.request);
  if (floor) return inLayer(floor, "floor");
  return user ?? inLayer(judgeTool(request.request, context), "builtin");
};
