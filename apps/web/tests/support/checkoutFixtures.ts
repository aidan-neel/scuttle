import type { NewThreadCheckoutState } from "../../src/components/home/NewThreadCheckout.tsx";

export const checkoutState = (
  overrides: Partial<NewThreadCheckoutState> = {},
): NewThreadCheckoutState => ({
  choice: { kind: "new-worktree", name: null, startFromOrigin: null },
  choose: () => undefined,
  worktrees: [],
  loadingWorktrees: false,
  reloadWorktrees: () => undefined,
  worktree: null,
  fields: () => ({ runtime: "worktree", branch: "main" }),
  ...overrides,
});
