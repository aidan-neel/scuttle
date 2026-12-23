import { Menu } from "@base-ui/react/menu";
import {
  Chat as ChatIcon,
  ChevronDown as ChevronDownIcon,
  Folder as FolderIcon,
  GitBranch as GitBranchIcon,
  Monitor as MonitorIcon,
  Plus as PlusIcon,
} from "@mynaui/icons-react";
import type { Agent, Project } from "@scuttle/contracts";
import { type BotAvatar, botAvatarFor } from "@scuttle/shared/botAvatar";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { motifInk, type WorkerMotif } from "@/components/ui/ditherPixels.ts";
import { Icon } from "@/components/ui/Icon.tsx";
import {
  MENU_ITEM_CLASS,
  MenuGroup,
  MenuPopup,
  MenuRadioItem,
  MenuSeparator,
} from "@/components/ui/Menu.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import { WorkerMotifMark } from "@/components/ui/WorkerMotifMark.tsx";
import type { NewThreadCheckoutState } from "./NewThreadCheckout.tsx";

const RESTING_AVATAR: BotAvatar = { shape: "orb", color: "blue" };
const GENERAL = "general";
const ITEM_ICON_CLASS = "shrink-0 text-fg-muted";

interface HomeHeroProps {
  readonly leadAgent: Agent | undefined;
  readonly agents: ReadonlyArray<Agent>;
  readonly onSelectLead: (agent: Agent) => void;
  readonly projects: ReadonlyArray<Project>;
  readonly activeProject: Project | null;
  readonly checkout: NewThreadCheckoutState;
  readonly onSelectProject: (project: Project) => void;
  readonly onSelectScratch: () => void;
  readonly onAddProject: () => void;
}

export function HomeHero({ leadAgent, agents, onSelectLead, ...project }: HomeHeroProps) {
  const avatar = leadAgent === undefined ? RESTING_AVATAR : botAvatarFor(leadAgent);

  return (
    <div className="-mt-4 mb-7 flex flex-col items-center gap-5 text-center">
      <div className="flex items-center justify-center gap-[1.125rem]">
        <Medallions motifs={["ring", "blocks"]} color={avatar.color} />
        {leadAgent !== undefined && agents.length > 1 ? (
          <LeadAgentMenu leadAgent={leadAgent} agents={agents} onSelectLead={onSelectLead} />
        ) : (
          <BotIdenticon avatar={avatar} size="xl" mood="idle" watching />
        )}
        <Medallions motifs={["diamond", "frame"]} color={avatar.color} />
      </div>
      <div className="flex max-w-full flex-wrap items-center justify-center text-[1.625rem] leading-8 font-medium tracking-[-0.018em] text-fg">
        <span>What’s next for</span>
        <HomeProjectMenu {...project} />
      </div>
    </div>
  );
}

function Medallions({
  motifs,
  color,
}: {
  readonly motifs: ReadonlyArray<WorkerMotif>;
  readonly color: BotAvatar["color"];
}) {
  return (
    <div aria-hidden="true" data-home-medallions="" className="flex items-center gap-3">
      {motifs.map((motif) => (
        <WorkerMotifMark
          key={motif}
          motif={motif}
          color={motifInk(color)}
          cell={2}
          className="size-10"
        />
      ))}
    </div>
  );
}

function LeadAgentMenu({
  leadAgent,
  agents,
  onSelectLead,
}: Pick<HomeHeroProps, "agents" | "onSelectLead"> & { readonly leadAgent: Agent }) {
  return (
    <Menu.Root modal={false}>
      <Tooltip content={`Talking to ${leadAgent.name}. Click to switch.`}>
        <Menu.Trigger
          aria-label={`Lead agent: ${leadAgent.name}`}
          className="block cursor-pointer rounded-[1.375rem] outline-none transition-transform duration-150 ease-out-quint hover:scale-[1.03] focus-visible:shadow-focus active:scale-[0.98]"
        >
          <BotIdenticon avatar={botAvatarFor(leadAgent)} size="xl" mood="idle" watching />
        </Menu.Trigger>
      </Tooltip>
      <MenuPopup label="Choose lead agent" align="center" sideOffset={8} className="min-w-52">
        <Menu.RadioGroup
          value={leadAgent.id}
          onValueChange={(next: unknown) => {
            const picked = agents.find((agent) => agent.id === next);
            if (picked !== undefined) onSelectLead(picked);
          }}
        >
          <MenuGroup label="Talk to">
            {agents.map((agent) => (
              <MenuRadioItem key={agent.id} value={agent.id}>
                <BotIdenticon avatar={botAvatarFor(agent)} size="row" />
                <span className="truncate">{agent.name}</span>
              </MenuRadioItem>
            ))}
          </MenuGroup>
        </Menu.RadioGroup>
      </MenuPopup>
    </Menu.Root>
  );
}

function HomeProjectMenu({
  projects,
  activeProject,
  checkout,
  onSelectProject,
  onSelectScratch,
  onAddProject,
}: Omit<HomeHeroProps, "leadAgent" | "agents" | "onSelectLead">) {
  const realProjects = projects.filter((project) => !project.isScratch);
  const label = activeProject?.name ?? "General";

  const selectProject = (next: unknown) => {
    if (next === GENERAL) {
      onSelectScratch();
      return;
    }
    const picked = realProjects.find((project) => project.id === next);
    if (picked !== undefined) onSelectProject(picked);
  };

  return (
    <Menu.Root modal={false}>
      <Menu.Trigger
        aria-label={`Project: ${label}`}
        className="group/project inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1.5 rounded-control py-0.5 pr-1.5 pl-2 text-fg outline-none transition-colors duration-(--dur-hover) ease-hover hover:bg-(--wash) focus-visible:shadow-focus data-popup-open:bg-(--wash)"
      >
        <span className="min-w-0 truncate">{label}</span>
        <Icon
          icon={ChevronDownIcon}
          className="size-[1.125rem] shrink-0 text-fg-muted transition-[rotate,color] duration-180 ease-out-quint group-hover/project:text-fg group-data-popup-open/project:rotate-180"
        />
      </Menu.Trigger>
      <MenuPopup label="Choose project" align="center" className="w-64">
        <Menu.RadioGroup value={activeProject?.id ?? GENERAL} onValueChange={selectProject}>
          {realProjects.map((project) => (
            <MenuRadioItem key={project.id} value={project.id}>
              <Icon icon={FolderIcon} className={ITEM_ICON_CLASS} />
              <span className="truncate">{project.name}</span>
            </MenuRadioItem>
          ))}
          <MenuRadioItem value={GENERAL}>
            <Icon icon={ChatIcon} className={ITEM_ICON_CLASS} />
            <span className="truncate">General</span>
          </MenuRadioItem>
        </Menu.RadioGroup>
        {activeProject?.isGitRepo === true && (
          <>
            <MenuSeparator />
            <WorkInOptions checkout={checkout} />
          </>
        )}
        <MenuSeparator />
        <Menu.Item onClick={onAddProject} className={MENU_ITEM_CLASS}>
          <Icon icon={PlusIcon} className={ITEM_ICON_CLASS} />
          Add project…
        </Menu.Item>
      </MenuPopup>
    </Menu.Root>
  );
}

function WorkInOptions({ checkout }: { readonly checkout: NewThreadCheckoutState }) {
  return (
    <Menu.RadioGroup
      value={checkout.choice.kind === "local" ? "local" : "worktree"}
      onValueChange={(next: unknown) =>
        checkout.choose(
          next === "local"
            ? { kind: "local" }
            : { kind: "new-worktree", name: null, startFromOrigin: null },
        )
      }
    >
      <MenuGroup label="Work in">
        <MenuRadioItem value="worktree">
          <Icon icon={GitBranchIcon} className={ITEM_ICON_CLASS} />
          <span className="truncate">New worktree</span>
        </MenuRadioItem>
        <MenuRadioItem value="local">
          <Icon icon={MonitorIcon} className={ITEM_ICON_CLASS} />
          <span className="truncate">Current checkout</span>
        </MenuRadioItem>
      </MenuGroup>
    </Menu.RadioGroup>
  );
}
