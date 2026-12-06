import { ChevronRight as ChevronRightIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { AgentMemory } from "@scuttle/contracts";
import type { AgentId } from "@scuttle/shared/ids";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useState } from "react";
import { DialogSettingRow } from "@/components/ui/DialogShell.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { PillLabel, pillTriggerClass } from "@/components/ui/Picker.tsx";
import { heightReveal, spring } from "@/lib/motion.ts";
import { cn } from "@/lib/utils";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import {
  AgentMemoryPanel,
  type AgentMemoryPanelProps,
  memoryCountLabel,
} from "./AgentMemoryPanel.tsx";

export function AgentMemoriesSection({ agentId }: { readonly agentId: AgentId }) {
  const memories = useWorkspaceSelector((s) => s.agentWork[agentId]?.memories);
  const { loadAgentDetail, searchMemories, updateMemory, deleteMemory } = useWorkspaceActions();

  return (
    <MemoriesSection
      memories={memories}
      onRefresh={() =>
        memories === undefined ? loadAgentDetail(agentId) : searchMemories(agentId, "")
      }
      onSetPinned={(memory, pinned) => updateMemory(agentId, memory.id, { pinned })}
      onDelete={(memory) => deleteMemory(agentId, memory.id)}
    />
  );
}

interface MemoriesSectionProps extends Omit<AgentMemoryPanelProps, "memories"> {
  readonly memories: ReadonlyArray<AgentMemory> | undefined;
  readonly onRefresh: () => Promise<unknown>;
}

export function MemoriesSection({
  memories,
  onRefresh,
  onSetPinned,
  onDelete,
}: MemoriesSectionProps) {
  const still = useReducedMotion() === true;
  const [open, setOpen] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const refresh = () =>
    onRefresh().then(
      () => setLoadError(null),
      (cause: unknown) => setLoadError(describeApiError(cause, "Could not load memories.")),
    );

  useEffect(() => {
    void refresh();
  }, []);

  const summary =
    memories !== undefined ? memoryCountLabel(memories.length) : (loadError ?? "Loading…");

  return (
    <>
      <DialogSettingRow label="Memories">
        <button
          type="button"
          tabIndex={0}
          aria-expanded={open}
          disabled={memories === undefined}
          className={pillTriggerClass(undefined, "field")}
          onClick={() => {
            if (!open) void refresh();
            setOpen(!open);
          }}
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
        {open && memories !== undefined && (
          <motion.div
            key="memories"
            {...heightReveal}
            transition={still ? { duration: 0 } : spring.snappy}
            className="overflow-hidden pr-1.5"
          >
            <AgentMemoryPanel memories={memories} onSetPinned={onSetPinned} onDelete={onDelete} />
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
