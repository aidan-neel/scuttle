import type { Agent, Thread } from "@scuttle/contracts";
import { botAvatarFor } from "@scuttle/shared/botAvatar";
import { BotIdenticon, type BotIdenticonSize } from "@/components/ui/BotIdenticon.tsx";
import type { AgentActivityStatus } from "@/lib/agentStatus.ts";
import { botMoodFor } from "@/lib/botMood.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";

interface LiveBotIdenticonProps {
  readonly agent: Agent;
  readonly status: AgentActivityStatus;
  readonly thread: Thread | undefined;
  readonly size: BotIdenticonSize;
  readonly className?: string | undefined;
}

export function LiveBotIdenticon({
  agent,
  status,
  thread,
  size,
  className,
}: LiveBotIdenticonProps) {
  const mood = useWorkspaceSelector((s) =>
    botMoodFor({
      status,
      thread,
      lastTurn: s.threadDetails[agent.primaryThreadId]?.turns.at(-1),
    }),
  );

  return (
    <BotIdenticon
      avatar={botAvatarFor(agent)}
      size={size}
      mood={mood}
      seed={agent.id}
      className={className}
    />
  );
}
