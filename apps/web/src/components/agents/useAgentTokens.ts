import type { Agent, AgentTokenReport } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { formatTokens } from "@/components/settings/usage/usageFormat.ts";
import { useWorkspaceActions } from "@/lib/workspace.tsx";

export type AgentTokens =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "ready"; report: AgentTokenReport };

export function tokenLabel(tokens: AgentTokens): string {
  if (tokens.kind === "loading") return "…";
  if (tokens.kind === "error") return "Unavailable";
  const { report } = tokens;
  if (report.models.length) return formatTokens(report.totals.processedTokens);
  return report.threads.some((t) => t.running) ? "Pending" : "No data";
}

export function useAgentTokens(agentId: Agent["id"], open: boolean): AgentTokens {
  const { getAgentTokens } = useWorkspaceActions();
  const [result, setResult] = useState<{ agentId: Agent["id"]; tokens: AgentTokens } | null>(null);
  useEffect(() => {
    if (!open) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function load() {
      try {
        const report = await getAgentTokens(agentId);
        if (disposed) return;
        setResult({ agentId, tokens: { kind: "ready", report } });
        if (report.threads.some((t) => t.running)) timer = setTimeout(load, 5000);
      } catch {
        if (!disposed) setResult({ agentId, tokens: { kind: "error" } });
      }
    }
    void load();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [agentId, open, getAgentTokens]);
  return result?.agentId === agentId ? result.tokens : { kind: "loading" };
}
