import { Play as PlayIcon } from "@mynaui/icons-react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";

interface IssueRunButtonProps {
  readonly botName: string;
  readonly running: boolean;
  readonly onRun: () => void;
}

export function IssueRunButton({ botName, running, onRun }: IssueRunButtonProps) {
  return (
    <Button
      variant="secondary"
      size="md"
      className="mt-2 max-w-full"
      morphWidth={false}
      disabled={running}
      onClick={onRun}
    >
      <Icon icon={PlayIcon} />
      <span className="min-w-0 truncate">{running ? "Starting…" : `Run with ${botName}`}</span>
    </Button>
  );
}
