import { ChevronRight as ChevronRightIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { AgentId } from "@scuttle/shared/ids";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useState } from "react";
import { DialogSettingRow } from "@/components/ui/DialogShell.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { PillLabel, pillTriggerClass } from "@/components/ui/Picker.tsx";
import { heightReveal, spring } from "@/lib/motion.ts";
import { cn } from "@/lib/utils";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import { AgentMemoryPanel, memoryCountLabel } from "./AgentMemoryPanel.tsx";

export function AgentMemoriesSection({ agentId }: { readonly agentId: AgentId }) {
  const still = useReducedMotion() === true;
  const memories = useWorkspaceSelector((s) => s.agentWork[agentId]?.memories);
  const { loadAgentDetail, updateMemory, deleteMemory } = useWorkspaceActions();
  const [open, setOpen] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const loaded = memories !== undefined;

  useEffect(() => {
    if (loaded) return;
    let active = true;
    loadAgentDetail(agentId).catch((cause: unknown) => {
      if (active) setLoadError(describeApiError(cause, "Could not load memories."));
    });
    return () => {
      active = false;
    };
  }, [agentId, loaded, loadAgentDetail]);

  const summary = loaded ? memoryCountLabel(memories.length) : (loadError ?? "Loading…");

  return (
    <>
      <DialogSettingRow label="Memories">
        <button
          type="button"
          aria-expanded={open}
          disabled={!loaded}
          className={pillTriggerClass(undefined, "field")}
          onClick={() => setOpen((prev) => !prev)}
        >
          <PillLabel>{summary}</PillLabel>
          <Icon
            icon={ChevronRightIcon}
            className={cn(
              "size-[0.6875rem] text-fg-faint transition-transform duration-(--dur-hover)",
              open && "rotate-90",
            )}
          />
        </button>
      </DialogSettingRow>
      <AnimatePresence initial={false}>
        {open && loaded && (
          <motion.div
            key="memories"
            {...heightReveal}
            transition={still ? { duration: 0 } : spring.snappy}
            className="overflow-hidden pr-1.5"
          >
            <AgentMemoryPanel
              memories={memories}
              onSetPinned={(memory, pinned) => updateMemory(agentId, memory.id, { pinned })}
              onDelete={(memory) => deleteMemory(agentId, memory.id)}
            />
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
