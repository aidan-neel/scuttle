import { approvalActions } from "@/components/thread/approvalOptions.ts";
import { formatUsd } from "@/components/settings/usage/usageFormat.ts";
import type { InboxItem } from "./inboxModel.ts";
import { recommendedAnswer } from "./questionAnswer.ts";

export type InboxVerdict = "approve" | "edit" | "retry" | "reject" | "snooze";

export type InboxCommand =
  | { readonly kind: "move"; readonly step: 1 | -1 }
  | { readonly kind: "verdict"; readonly verdict: InboxVerdict };

export interface VerdictAction {
  readonly verdict: InboxVerdict;
  readonly label: string;
  /** Asks for a second press, for what cannot be taken back. */
  readonly confirm: string | null;
}

const COMMANDS: Readonly<Record<string, InboxCommand>> = {
  j: { kind: "move", step: 1 },
  arrowdown: { kind: "move", step: 1 },
  k: { kind: "move", step: -1 },
  arrowup: { kind: "move", step: -1 },
  a: { kind: "verdict", verdict: "approve" },
  e: { kind: "verdict", verdict: "edit" },
  r: { kind: "verdict", verdict: "retry" },
  x: { kind: "verdict", verdict: "reject" },
  h: { kind: "verdict", verdict: "snooze" },
};

export const VERDICT_KEY: Record<InboxVerdict, string> = {
  approve: "A",
  edit: "E",
  retry: "R",
  reject: "X",
  snooze: "H",
};

export interface InboxKeyPress {
  readonly key: string;
  readonly modified: boolean;
  readonly composing: boolean;
  readonly repeat: boolean;
  readonly inField: boolean;
}

/** A held key may walk the list, but it never gives a second verdict. */
export const inboxCommandFor = (press: InboxKeyPress): InboxCommand | null => {
  if (press.modified || press.composing || press.inField) return null;
  const command = COMMANDS[press.key.toLowerCase()] ?? null;
  return command?.kind === "verdict" && press.repeat ? null : command;
};

const SNOOZE: VerdictAction = { verdict: "snooze", label: "Snooze", confirm: null };
const STEER: VerdictAction = { verdict: "edit", label: "Steer", confirm: null };
const HIDE: VerdictAction = { verdict: "reject", label: "Hide", confirm: null };

const actionsFor = (item: InboxItem): ReadonlyArray<VerdictAction> => {
  switch (item.kind) {
    case "approval": {
      const actions = approvalActions(item.approval.options);
      const approve = actions.find((action) => action.role === "approve");
      const deny = actions.find((action) => action.role === "deny");
      const broad = approve !== undefined && approve.key === null;
      return [
        ...(approve === undefined
          ? []
          : [
              {
                verdict: "approve",
                label: broad ? approve.option.label : "Allow",
                confirm: broad || item.risk === "high" ? "Allow anyway" : null,
              } as const,
            ]),
        ...(deny === undefined
          ? []
          : [{ verdict: "reject", label: "Deny", confirm: null } as const, STEER]),
      ];
    }
    case "question": {
      const recommended = recommendedAnswer(item.approval);
      return [
        ...(recommended === null
          ? []
          : [{ verdict: "approve", label: recommended.label, confirm: null } as const]),
        { verdict: "edit", label: "Write answer", confirm: null },
        { verdict: "reject", label: "Skip", confirm: null },
      ];
    }
    case "unread":
      return [HIDE];
    case "issue":
      return [
        { verdict: "approve", label: "Go ahead", confirm: null },
        { verdict: "edit", label: "Reply", confirm: null },
        { verdict: "reject", label: "Cancel issue", confirm: "Cancel issue?" },
      ];
    case "pull":
      return [
        ...(item.readiness === "mergeable"
          ? [{ verdict: "approve", label: "Merge", confirm: "Confirm merge" } as const]
          : []),
        ...(item.readiness === "fixes" && item.thread !== undefined
          ? [{ verdict: "retry", label: "Fix", confirm: null } as const]
          : []),
        ...(item.thread === undefined ? [] : [STEER]),
        HIDE,
      ];
    case "review":
      return [{ verdict: "retry", label: "Run again", confirm: null }, HIDE];
    case "failed":
      return [
        { verdict: "retry", label: "Retry", confirm: null },
        STEER,
        { verdict: "reject", label: "Dismiss", confirm: null },
      ];
    case "budget":
      return [
        {
          verdict: "approve",
          label: `Raise to ${formatUsd(item.pause.nextCapUsd)}`,
          confirm: null,
        },
        { verdict: "reject", label: "Stop", confirm: null },
        STEER,
      ];
  }
};

export const verdictActions = (item: InboxItem): ReadonlyArray<VerdictAction> => [
  ...actionsFor(item),
  SNOOZE,
];

export const findVerdict = (item: InboxItem, verdict: InboxVerdict): VerdictAction | undefined =>
  verdictActions(item).find((action) => action.verdict === verdict);
