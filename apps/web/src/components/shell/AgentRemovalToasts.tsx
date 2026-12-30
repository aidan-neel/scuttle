import { Check as CheckIcon, DangerTriangle as DangerTriangleIcon } from "@mynaui/icons-react";
import { AnimatePresence } from "motion/react";
import { useEffect } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { ToastCard } from "@/components/ui/ToastCard.tsx";
import {
  type AgentRemovalNotice,
  dismissAgentRemoval,
  retryAgentRemoval,
  useAgentRemovalNotices,
} from "@/lib/agentRemovals.ts";

const REMOVED_MS = 4000;

const markOf = (kind: AgentRemovalNotice["kind"]) => {
  if (kind === "removing") return <DotSpinner variant="working" label="Working" />;
  if (kind === "removed") return <Icon icon={CheckIcon} className="size-4 text-success" />;

  return <Icon icon={DangerTriangleIcon} className="size-4 text-danger" />;
};

const TITLE: Record<AgentRemovalNotice["kind"], (name: string) => string> = {
  removing: (name) => `Removing ${name}`,
  removed: (name) => `Removed ${name}`,
  failed: (name) => `Couldn’t remove ${name}`,
};

function AgentRemovalToast({ notice }: { readonly notice: AgentRemovalNotice }) {
  const { id, kind, name } = notice;

  useEffect(() => {
    if (kind !== "removed") return;
    const timer = setTimeout(() => dismissAgentRemoval(id), REMOVED_MS);
    return () => clearTimeout(timer);
  }, [id, kind]);

  return (
    <ToastCard
      mark={markOf(kind)}
      title={TITLE[kind](name)}
      detail={notice.kind === "failed" ? notice.detail : undefined}
      action={
        kind === "failed" && (
          <Button variant="secondary" size="sm" onClick={() => retryAgentRemoval(id)}>
            Try again
          </Button>
        )
      }
      dismissLabel={`Dismiss ${name} notification`}
      onDismiss={() => dismissAgentRemoval(id)}
    />
  );
}

export function AgentRemovalToasts() {
  const notices = useAgentRemovalNotices();

  return (
    <AnimatePresence>
      {notices.map((notice) => (
        <AgentRemovalToast key={notice.id} notice={notice} />
      ))}
    </AnimatePresence>
  );
}
