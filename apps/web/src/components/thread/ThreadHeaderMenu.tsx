import { Menu } from "@base-ui/react/menu";
import { Dots as DotsIcon, Users as UsersIcon } from "@mynaui/icons-react";
import type { Thread } from "@scuttle/contracts";
import { useState } from "react";
import { ThreadWorkersModal } from "@/components/agents/AgentWorkersModal.tsx";
import { useThreadWorkers } from "@/components/agents/agentWorkers.ts";
import { buttonClass } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { MENU_ITEM_CLASS, MenuPopup } from "@/components/ui/Menu.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";

export function ThreadHeaderMenu({ thread }: { readonly thread: Pick<Thread, "id" | "title"> }) {
  const workerCount = useThreadWorkers(thread.id).length;
  const [workersOpen, setWorkersOpen] = useState(false);

  return (
    <>
      {workerCount > 0 && (
        <Menu.Root>
          <Tooltip content="Thread options">
            <Menu.Trigger
              aria-label="Thread options"
              className={buttonClass(
                "ghost",
                "icon",
                "data-popup-open:bg-(--wash) data-popup-open:text-fg [@media(pointer:coarse)]:after:absolute [@media(pointer:coarse)]:after:inset-x-0 [@media(pointer:coarse)]:after:-inset-y-2",
              )}
            >
              <Icon icon={DotsIcon} />
            </Menu.Trigger>
          </Tooltip>
          <MenuPopup label={`${thread.title} actions`} align="end">
            <Menu.Item onClick={() => setWorkersOpen(true)} className={MENU_ITEM_CLASS}>
              <Icon icon={UsersIcon} className="text-fg-muted" />
              <span className="flex-1">Workers</span>
              <span className="pl-4 text-fg-muted tabular-nums">{workerCount}</span>
            </Menu.Item>
          </MenuPopup>
        </Menu.Root>
      )}
      <ThreadWorkersModal thread={thread} open={workersOpen} onOpenChange={setWorkersOpen} />
    </>
  );
}
