import type { ApprovalOption } from "@scuttle/contracts";

/** What an option does: the one safe approval, a broader one, or a refusal. */
export type ApprovalRole = "approve" | "broader" | "deny";

export type ApprovalKey = "Enter" | "Escape";

export interface ApprovalAction {
  readonly option: ApprovalOption;
  readonly role: ApprovalRole;
  readonly key: ApprovalKey | null;
}

const DENIES = /^(decline|deny|reject|cancel|abort)/i;
const BROADENS = /always|session|all\b/i;

const matches = (pattern: RegExp, option: ApprovalOption) =>
  pattern.test(option.id) || pattern.test(option.label);

/**
 * Orders a provider's options into one action row: the narrowest approval first, as the one that
 * Enter picks, then broader approvals in the provider's order, then refusals, the first of which
 * Escape picks. Enter never grants a session-wide or permanent rule.
 */
export const approvalActions = (
  options: ReadonlyArray<ApprovalOption>,
): ReadonlyArray<ApprovalAction> => {
  const approvals = options.filter((option) => !matches(DENIES, option));
  const denials = options.filter((option) => matches(DENIES, option));
  const primary = approvals.find((option) => !matches(BROADENS, option)) ?? approvals[0];

  return [
    ...(primary === undefined ? [] : [{ option: primary, role: "approve", key: "Enter" } as const]),
    ...approvals
      .filter((option) => option !== primary)
      .map((option) => ({ option, role: "broader", key: null }) as const),
    ...denials.map(
      (option, index) => ({ option, role: "deny", key: index === 0 ? "Escape" : null }) as const,
    ),
  ];
};

export interface ApprovalKeyPress {
  readonly key: string;
  /** Focus sits on a control that answers Enter itself, such as one of the option buttons. */
  readonly onControl: boolean;
  readonly modified: boolean;
  readonly composing: boolean;
  readonly repeat: boolean;
}

/** The option a key press inside the card answers with, or null when the key isn't the card's. */
export const approvalKeyChoice = (
  actions: ReadonlyArray<ApprovalAction>,
  press: ApprovalKeyPress,
): string | null => {
  if (press.modified || press.composing || press.repeat) return null;
  if (press.key === "Enter" && press.onControl) return null;
  if (press.key !== "Enter" && press.key !== "Escape") return null;

  return actions.find((action) => action.key === press.key)?.option.id ?? null;
};
