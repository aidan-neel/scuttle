import { useNeedsYouSummary } from "@/components/captains/api.ts";

/** Asks, approvals, open pull requests and review findings, the same total Captain badges add up to. */
export function useNeedsYouCount(): number {
  return useNeedsYouSummary()?.total ?? 0;
}
