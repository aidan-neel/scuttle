import type { CaptainAvatar } from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import { Menu } from "@base-ui/react/menu";
import { Cog, Dots, PanelRight, UserPlus } from "@mynaui/icons-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { MENU_ITEM_CLASS, MenuPopup } from "@/components/ui/Menu.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import { WorkerMotifMark } from "@/components/ui/WorkerMotifMark.tsx";
import { CaptainFace } from "./CaptainFace.tsx";
import { CREW_DISC, crewLook } from "./crewLook.ts";

const CREW_SHOWN = 5;

export interface CrewMember {
  readonly threadId: ThreadId;
  readonly name: string;
}

export function CrewMarks({
  crew,
  onOpenCrew,
}: {
  readonly crew: ReadonlyArray<CrewMember>;
  readonly onOpenCrew: ((threadId: ThreadId) => void) | undefined;
}) {
  const hidden = crew.length - CREW_SHOWN;
  if (crew.length === 0) return null;

  return (
    <ul aria-label="Crew" className="flex shrink-0 items-center gap-1 px-1.5">
      {crew.slice(0, CREW_SHOWN).map((member, place) => {
        const look = crewLook(place);
        return (
          <li key={member.threadId} className="flex">
            <Tooltip content={member.name}>
              <button
                type="button"
                tabIndex={0}
                aria-label={member.name}
                onClick={() => onOpenCrew?.(member.threadId)}
                className="relative cursor-pointer rounded-full outline-none before:absolute before:-inset-x-0.5 before:-inset-y-1 focus-visible:shadow-focus"
              >
                <WorkerMotifMark motif={look.motif} color={look.color} className={CREW_DISC} />
              </button>
            </Tooltip>
          </li>
        );
      })}
      {hidden > 0 && <li className="pl-0.5 text-meta text-fg-muted tabular-nums">+{hidden}</li>}
    </ul>
  );
}

export function PanelButton({
  paneOpen,
  onTogglePane,
}: {
  readonly paneOpen: boolean;
  readonly onTogglePane: () => void;
}) {
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={paneOpen ? "Close panel" : "Open panel"}
      aria-pressed={paneOpen}
      onClick={onTogglePane}
      className="text-fg-muted"
    >
      <Icon icon={PanelRight} />
    </Button>
  );
}

export function CaptainHeader({
  name,
  avatar,
  crew = [],
  onOpenCrew,
  onPromote,
  onOpenSettings,
  menu,
  paneOpen,
  onTogglePane,
}: {
  readonly name: string;
  readonly avatar: CaptainAvatar | null;
  readonly crew?: ReadonlyArray<CrewMember>;
  readonly onOpenCrew?: (threadId: ThreadId) => void;
  readonly onPromote?: () => void;
  readonly onOpenSettings?: () => void;
  /** More items for the More menu, built from `ui/Menu`. */
  readonly menu?: ReactNode;
  readonly paneOpen: boolean;
  readonly onTogglePane: () => void;
}) {
  const hasMenu = onPromote !== undefined || onOpenSettings !== undefined || menu !== undefined;

  return (
    <header className="flex h-12 shrink-0 items-center gap-[0.5625rem] pr-2.5 pl-3.5">
      {avatar !== null && <CaptainFace avatar={avatar} size="header" />}
      <h1 className="min-w-0 flex-1 truncate text-sm/[1.3125rem] font-semibold text-fg">{name}</h1>
      <CrewMarks crew={crew} onOpenCrew={onOpenCrew} />
      {hasMenu && (
        <Menu.Root>
          <Menu.Trigger
            render={
              <Button variant="ghost" size="icon" aria-label="More" className="text-fg-muted">
                <Icon icon={Dots} strokeWidth={3} />
              </Button>
            }
          />
          <MenuPopup label="More" align="end">
            {onOpenSettings !== undefined && (
              <Menu.Item onClick={onOpenSettings} className={MENU_ITEM_CLASS}>
                <Icon icon={Cog} />
                Captain settings
              </Menu.Item>
            )}
            {onPromote !== undefined && (
              <Menu.Item onClick={onPromote} className={MENU_ITEM_CLASS}>
                <Icon icon={UserPlus} />
                Make Captain
              </Menu.Item>
            )}
            {menu}
          </MenuPopup>
        </Menu.Root>
      )}
      <PanelButton paneOpen={paneOpen} onTogglePane={onTogglePane} />
    </header>
  );
}
