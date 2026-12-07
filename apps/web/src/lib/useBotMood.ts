import type { Agent, Thread } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import type { AgentActivityStatus } from "@/lib/agentStatus.ts";
import { type BotMood, botMoodFor, CELEBRATE_MS, celebratesAfter } from "@/lib/botMood.ts";
import { useThreadLive } from "@/lib/liveStore.ts";
import { useServerOnline } from "@/lib/serverLink.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";

interface AgentMoodInput {
  readonly agent: Pick<Agent, "primaryThreadId">;
  readonly status: AgentActivityStatus;
  readonly thread: Thread | undefined;
  readonly compacting?: boolean | undefined;
}

export function useAgentMood({ agent, status, thread, compacting }: AgentMoodInput): BotMood {
  const live = useThreadLive(agent.primaryThreadId);
  const online = useServerOnline();

  return useWorkspaceSelector((s) =>
    botMoodFor({
      status,
      thread,
      lastTurn: s.threadDetails[agent.primaryThreadId]?.turns.at(-1),
      live,
      compacting,
      online,
    }),
  );
}

/** Holds a warm "done" face for a moment after a busy bot settles, then eases back to idle. */
export function useCelebratedMood(mood: BotMood): BotMood {
  const [previous, setPrevious] = useState(mood);
  const [celebrating, setCelebrating] = useState(false);

  if (previous !== mood) {
    setPrevious(mood);
    setCelebrating(celebratesAfter(previous, mood));
  }

  useEffect(() => {
    if (!celebrating) return;
    const timer = setTimeout(() => setCelebrating(false), CELEBRATE_MS);
    return () => clearTimeout(timer);
  }, [celebrating]);

  return celebrating ? "happy" : mood;
}
