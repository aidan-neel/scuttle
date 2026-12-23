import { Play as PlayIcon } from "@mynaui/icons-react";
import type { BotAvatar } from "@scuttle/shared/botAvatar";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";

interface IssueRunButtonProps {
  readonly botName: string;
  readonly avatar?: BotAvatar;
  readonly running: boolean;
  readonly onRun: () => void;
}

export function IssueRunButton({ botName, avatar, running, onRun }: IssueRunButtonProps) {
  return (
    <Button
      variant="keycap"
      size="lg"
      className="mt-4 h-9 max-w-full gap-2 rounded-[0.625rem] pr-3.5 pl-2.5"
      morphWidth={false}
      disabled={running}
      onClick={onRun}
    >
      {avatar !== undefined ? (
        <BotIdenticon avatar={avatar} size="sm" className="size-4.5 shrink-0" />
      ) : (
        <Icon icon={PlayIcon} />
      )}
      <span className="min-w-0 truncate">{running ? "Starting…" : `Run with ${botName}`}</span>
    </Button>
  );
}
