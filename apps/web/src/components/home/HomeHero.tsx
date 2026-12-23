import { Menu } from "@base-ui/react/menu";
import {
  Check as CheckIcon,
  ChevronDown as ChevronDownIcon,
  Plus as PlusIcon,
} from "@mynaui/icons-react";
import type { Agent, Project } from "@scuttle/contracts";
import { botAvatarFor } from "@scuttle/shared/botAvatar";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { BOT_DITHER_PALETTES, type WorkerMotif } from "@/components/ui/ditherPixels.ts";
import { WorkerMotifMark } from "@/components/ui/WorkerMotifMark.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { MENU_ITEM_CLASS, MenuSeparator } from "@/components/ui/Menu.tsx";
import { ScuttleLogo } from "@/components/ui/ScuttleLogo.tsx";
import { cn } from "@/lib/utils.ts";

interface HomeHeroProps {
  readonly leadAgent: Agent | undefined;
  readonly projects: ReadonlyArray<Project>;
  readonly activeProject: Project | null;
  readonly onSelectProject: (project: Project) => void;
  readonly onSelectScratch: () => void;
  readonly onAddProject: () => void;
}

const LEFT_MOTIFS: ReadonlyArray<WorkerMotif> = ["ring", "blocks"];
const RIGHT_MOTIFS: ReadonlyArray<WorkerMotif> = ["diamond", "frame"];

export function HomeHero({
  leadAgent,
  projects,
  activeProject,
  onSelectProject,
  onSelectScratch,
  onAddProject,
}: HomeHeroProps) {
  const realProjects = projects.filter((p) => !p.isScratch);
  const projectLabel = activeProject?.name ?? "Scuttle";
  const leadAvatar = leadAgent !== undefined ? botAvatarFor(leadAgent) : null;
  const motifColor = leadAvatar !== null ? BOT_DITHER_PALETTES[leadAvatar.color].accent : "#7f9cff";

  return (
    <div className="-mt-4 mb-7 flex flex-col items-center gap-4 text-center">
      <div className="flex items-center justify-center gap-2.5">
        {LEFT_MOTIFS.map((motif) => (
          <WorkerMotifMark
            key={motif}
            motif={motif}
            color={motifColor}
            className="size-8 bg-raised/90"
          />
        ))}
        <div className="mx-0.5">
          {leadAvatar !== null ? (
            <BotIdenticon avatar={leadAvatar} size="xl" mood="idle" watching />
          ) : (
            <ScuttleLogo className="text-[1.75rem] text-fg" wordmark={false} />
          )}
        </div>
        {RIGHT_MOTIFS.map((motif) => (
          <WorkerMotifMark
            key={motif}
            motif={motif}
            color={motifColor}
            className="size-8 bg-raised/90"
          />
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-center gap-0.5 text-[1.375rem] leading-tight font-medium tracking-[-0.02em] text-fg">
        <span>What&apos;s next for</span>
        <Menu.Root modal={false}>
          <Menu.Trigger
            aria-label={`Project: ${projectLabel}`}
            className="inline-flex cursor-pointer items-center gap-1 rounded-control px-1.5 py-0.5 text-fg outline-none transition-colors duration-(--dur-hover) hover:bg-fg/6 focus-visible:shadow-focus"
          >
            <span>{projectLabel}</span>
            <Icon icon={ChevronDownIcon} className="size-4 text-fg-muted" />
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Positioner
              side="bottom"
              align="center"
              sideOffset={6}
              positionMethod="fixed"
              className="z-50 outline-none"
            >
              <Menu.Popup
                aria-label="Choose project"
                className="min-w-52 origin-(--transform-origin) rounded-card bg-menu p-1 shadow-menu outline-none"
              >
                <Menu.Item
                  onClick={onSelectScratch}
                  className={cn(MENU_ITEM_CLASS, "justify-between")}
                >
                  <span>No project</span>
                  {activeProject === null && (
                    <Icon icon={CheckIcon} className="size-3.5 text-fg-secondary" />
                  )}
                </Menu.Item>
                {realProjects.length > 0 && <MenuSeparator />}
                {realProjects.map((project) => {
                  const active = activeProject?.id === project.id;
                  return (
                    <Menu.Item
                      key={project.id}
                      onClick={() => onSelectProject(project)}
                      className={cn(MENU_ITEM_CLASS, "justify-between")}
                    >
                      <span className="min-w-0 truncate">{project.name}</span>
                      {active && <Icon icon={CheckIcon} className="size-3.5 text-fg-secondary" />}
                    </Menu.Item>
                  );
                })}
                <MenuSeparator />
                <Menu.Item onClick={onAddProject} className={MENU_ITEM_CLASS}>
                  <Icon icon={PlusIcon} className="text-fg-muted" />
                  <span>Add project…</span>
                </Menu.Item>
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
      </div>
    </div>
  );
}
