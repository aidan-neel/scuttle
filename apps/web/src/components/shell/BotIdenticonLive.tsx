import type { Agent, Thread } from "@scuttle/contracts";
import { botAvatarFor } from "@scuttle/shared/botAvatar";
import { BotIdenticon, type BotIdenticonSize } from "@/components/ui/BotIdenticon.tsx";
import type { AgentActivityStatus } from "@/lib/agentStatus.ts";
import { useAgentMood } from "@/lib/useBotMood.ts";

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
  const mood = useAgentMood({ agent, status, thread });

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
