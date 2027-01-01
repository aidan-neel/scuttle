import type { PolicyVerdict } from "@scuttle/contracts";
import type { ShellInvocation } from "./shellCommands.ts";

export interface PolicyContext {
  readonly cwd: string;
  readonly home: string;
  /** The branch checked out in `cwd`, when Scuttle knows it. */
  readonly branch: string | null;
}

export interface PolicyMatch {
  readonly verdict: PolicyVerdict;
  readonly ruleId: string;
  readonly reason: string;
}

export type InvocationRule = (
  invocation: ShellInvocation,
  context: PolicyContext,
) => PolicyMatch | null;

export const deny = (ruleId: string, reason: string): PolicyMatch => ({
  verdict: "deny",
  ruleId,
  reason,
});

export const ask = (ruleId: string, reason: string): PolicyMatch => ({
  verdict: "ask",
  ruleId,
  reason,
});

export const allow = (ruleId: string, reason: string): PolicyMatch => ({
  verdict: "allow",
  ruleId,
  reason,
});

/** The arguments that are not options. */
export const operands = (invocation: ShellInvocation): ReadonlyArray<string> => {
  const end = invocation.args.findIndex(({ value }) => value === "--");
  return invocation.args.flatMap(({ value }, index) =>
    value === "--" || (value.startsWith("-") && value !== "-" && (end === -1 || index < end))
      ? []
      : [value],
  );
};

export const hasFlag = (invocation: ShellInvocation, short: string, long?: RegExp): boolean =>
  invocation.args.some(
    ({ value }) =>
      (/^-[a-zA-Z]+$/.test(value) && [...short].some((flag) => value.includes(flag))) ||
      (long !== undefined && long.test(value)),
  );
