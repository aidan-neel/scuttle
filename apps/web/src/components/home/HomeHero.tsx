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
import { Icon } from "@/components/ui/Icon.tsx";
import { MENU_ITEM_CLASS, MenuGroup, MenuSeparator } from "@/components/ui/Menu.tsx";
import { ScuttleLogo } from "@/components/ui/ScuttleLogo.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import { WorkerMotifMark } from "@/components/ui/WorkerMotifMark.tsx";
import { cn } from "@/lib/utils.ts";
import type { NewThreadCheckoutState } from "./NewThreadCheckout.tsx";

export type WorkerRoleKey = "explorer" | "builder" | "tester" | "reviewer";

interface WorkerRoleSpec {
  readonly key: WorkerRoleKey;
  readonly label: string;
  readonly motif: WorkerMotif;
}

const LEFT_ROLES: ReadonlyArray<WorkerRoleSpec> = [
  { key: "explorer", label: "Explorer", motif: "ring" },
  { key: "builder", label: "Builder", motif: "blocks" },
];

const RIGHT_ROLES: ReadonlyArray<WorkerRoleSpec> = [
  { key: "tester", label: "Tester", motif: "diamond" },
  { key: "reviewer", label: "Reviewer", motif: "frame" },
];

interface HomeHeroProps {
  readonly leadAgent: Agent | undefined;
  readonly agents: ReadonlyArray<Agent>;
  readonly onSelectLead: (agent: Agent) => void;
  readonly projects: ReadonlyArray<Project>;
  readonly activeProject: Project | null;
  readonly checkout: NewThreadCheckoutState;
  readonly disabledRoles: ReadonlySet<WorkerRoleKey>;
  readonly onToggleRole: (role: WorkerRoleKey) => void;
  readonly onSelectProject: (project: Project) => void;
  readonly onSelectScratch: () => void;
  readonly onAddProject: () => void;
}

function WorkerRoleButton({
  role,
  enabled,
  accentColor,
  onToggle,
}: {
  readonly role: WorkerRoleSpec;
  readonly enabled: boolean;
  readonly accentColor: string;
  readonly onToggle: () => void;
}) {
  const tip = enabled ? role.label : `${role.label} is sitting out`;

  return (
    <Tooltip content={tip}>
      <button
        type="button"
        tabIndex={0}
        aria-label={tip}
        aria-pressed={enabled}
        onClick={onToggle}
        className={cn(
          "grid size-8 cursor-pointer place-items-center rounded-full outline-none transition-all duration-150 focus-visible:shadow-focus",
          enabled
            ? "bg-raised/90 hover:scale-[1.06] hover:bg-hover"
            : "bg-raised/50 opacity-75 hover:bg-raised",
        )}
      >
        <WorkerMotifMark
          motif={role.motif}
          color={enabled ? accentColor : "#5c5c5c"}
          className="size-8 bg-transparent"
        />
      </button>
    </Tooltip>
  );
}

export function HomeHero({
  leadAgent,
  agents,
  onSelectLead,
  projects,
  activeProject,
  checkout,
  disabledRoles,
  onToggleRole,
  onSelectProject,
  onSelectScratch,
  onAddProject,
}: HomeHeroProps) {
  const realProjects = projects.filter((p) => !p.isScratch);
  const projectLabel = activeProject?.name ?? "Scuttle";
  const leadAvatar = leadAgent !== undefined ? botAvatarFor(leadAgent) : null;
  const motifColor = leadAvatar !== null ? BOT_DITHER_PALETTES[leadAvatar.color].accent : "#7f9cff";
  const inWorktree = checkout.choice.kind !== "local";

  return (
    <div className="-mt-4 mb-7 flex flex-col items-center gap-4 text-center">
      <div className="flex items-center justify-center gap-2.5">
        {LEFT_ROLES.map((role) => (
          <WorkerRoleButton
            key={role.key}
            role={role}
            enabled={!disabledRoles.has(role.key)}
            accentColor={motifColor}
            onToggle={() => onToggleRole(role.key)}
          />
        ))}
        <div className="mx-0.5">
          {leadAvatar !== null && leadAgent !== undefined ? (
            agents.length > 1 ? (
              <Menu.Root modal={false}>
                <Tooltip content={`Talking to ${leadAgent.name}. Click to switch.`}>
                  <Menu.Trigger
                    aria-label={`Lead agent: ${leadAgent.name}`}
                    className="block cursor-pointer rounded-[1.375rem] outline-none transition-transform duration-150 hover:scale-[1.03] focus-visible:shadow-focus"
                  >
                    <BotIdenticon avatar={leadAvatar} size="xl" mood="idle" watching />
                  </Menu.Trigger>
                </Tooltip>
                <Menu.Portal>
                  <Menu.Positioner
                    side="bottom"
                    align="center"
                    sideOffset={8}
                    positionMethod="fixed"
                    className="z-50 outline-none"
                  >
                    <Menu.Popup
                      aria-label="Choose lead agent"
                      className="min-w-52 origin-(--transform-origin) rounded-card bg-menu p-1 shadow-menu outline-none"
                    >
                      <MenuGroup label="Talk to">
                        {agents.map((agent) => {
                          const active = agent.id === leadAgent.id;
                          return (
                            <Menu.Item
                              key={agent.id}
                              onClick={() => onSelectLead(agent)}
                              className={cn(MENU_ITEM_CLASS, "justify-between")}
                            >
                              <span className="flex min-w-0 items-center gap-2">
                                <BotIdenticon avatar={botAvatarFor(agent)} size="sm" />
                                <span className="truncate">{agent.name}</span>
                              </span>
                              {active && (
                                <Icon
                                  icon={CheckIcon}
                                  className="size-3.5 shrink-0 text-fg-secondary"
                                />
                              )}
                            </Menu.Item>
                          );
                        })}
                      </MenuGroup>
                    </Menu.Popup>
                  </Menu.Positioner>
                </Menu.Portal>
              </Menu.Root>
            ) : (
              <BotIdenticon avatar={leadAvatar} size="xl" mood="idle" watching />
            )
          ) : (
            <ScuttleLogo className="text-[1.75rem] text-fg" wordmark={false} />
          )}
        </div>
        {RIGHT_ROLES.map((role) => (
          <WorkerRoleButton
            key={role.key}
            role={role}
            enabled={!disabledRoles.has(role.key)}
            accentColor={motifColor}
            onToggle={() => onToggleRole(role.key)}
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
                className="min-w-56 origin-(--transform-origin) rounded-card bg-menu p-1 shadow-menu outline-none"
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
                {activeProject?.isGitRepo === true && (
                  <>
                    <MenuSeparator />
                    <MenuGroup label="Work in">
                      <Menu.Item
                        onClick={() =>
                          checkout.choose({
                            kind: "new-worktree",
                            name: null,
                            startFromOrigin: null,
                          })
                        }
                        className={cn(MENU_ITEM_CLASS, "justify-between")}
                      >
                        <span>A new worktree</span>
                        {inWorktree && (
                          <Icon icon={CheckIcon} className="size-3.5 text-fg-secondary" />
                        )}
                      </Menu.Item>
                      <Menu.Item
                        onClick={() => checkout.choose({ kind: "local" })}
                        className={cn(MENU_ITEM_CLASS, "justify-between")}
                      >
                        <span>The current checkout</span>
                        {!inWorktree && (
                          <Icon icon={CheckIcon} className="size-3.5 text-fg-secondary" />
                        )}
                      </Menu.Item>
                    </MenuGroup>
                  </>
                )}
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
