import type { Agent } from "@scuttle/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useRef } from "react";
import { COMPOSER_ID } from "@/components/shell/AppShell.tsx";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog.tsx";
import { startAgentRemoval } from "@/lib/agentRemovals.ts";
import { focusEditorElement, focusIsLost, focusLeft } from "@/lib/editorReturnFocus.ts";
import type { OpenerReturnFocus } from "@/lib/openerReturnFocus.ts";
import { useWorkspaceActions } from "@/lib/workspace.tsx";
import { REMOVE_AGENT_DESCRIPTION } from "./removeAgentCopy.ts";

interface AgentPageRemoveConfirmProps {
  readonly agent: Agent;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

export function AgentPageRemoveConfirm({ agent, open, onOpenChange }: AgentPageRemoveConfirmProps) {
  const navigate = useNavigate();
  const { deleteAgent } = useWorkspaceActions();
  const leavingRef = useRef(false);
  const popupRef = useRef<HTMLDivElement | null>(null);

  // The removal unmounts this dialog with the bot's page, and Base UI would then hand focus to the
  // last control any earlier dialog returned to, such as New bot. Home's composer takes it instead.
  const returnFocus: OpenerReturnFocus = {
    popupRef,
    finalFocus: () => !leavingRef.current && !focusLeft(popupRef.current),
  };

  const remove = async () => {
    leavingRef.current = true;
    void startAgentRemoval({
      id: agent.id,
      name: agent.name,
      run: () => deleteAgent(agent.id),
    });
    await navigate({ to: "/" });
    const composer = document.getElementById(COMPOSER_ID);
    if (composer !== null && focusIsLost()) focusEditorElement(composer);
  };

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Remove ${agent.name}?`}
      description={REMOVE_AGENT_DESCRIPTION}
      confirmLabel="Remove agent"
      returnFocus={returnFocus}
      onConfirm={remove}
    />
  );
}
