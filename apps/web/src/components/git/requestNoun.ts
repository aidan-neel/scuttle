import type { ForgeKind } from "@scuttle/contracts";

export const REQUEST_NOUN: Record<ForgeKind, { readonly short: string; readonly long: string }> = {
  github: { short: "PR", long: "pull request" },
  gitlab: { short: "MR", long: "merge request" },
};
