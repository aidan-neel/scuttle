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
    <Button variant="secondary" size="md" className="mt-2" disabled={running} onClick={onRun}>
      <Icon icon={PlayIcon} />
      {running ? "Starting…" : `Run with ${botName}`}
    </Button>
  );
}
