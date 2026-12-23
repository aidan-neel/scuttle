import { Menu } from "@base-ui/react/menu";
import type { Agent } from "@scuttle/contracts";
import { type BotAvatar, botAvatarFor } from "@scuttle/shared/botAvatar";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { motifInk, type WorkerMotif } from "@/components/ui/ditherPixels.ts";
import { MenuGroup, MenuPopup, MenuRadioItem } from "@/components/ui/Menu.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import { WorkerMotifMark } from "@/components/ui/WorkerMotifMark.tsx";

const RESTING_AVATAR: BotAvatar = { shape: "orb", color: "blue" };

interface HomeHeroProps {
  readonly leadAgent: Agent | undefined;
  readonly agents: ReadonlyArray<Agent>;
  readonly onSelectLead: (agent: Agent) => void;
}

export function HomeHero({ leadAgent, agents, onSelectLead }: HomeHeroProps) {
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
      <h1 className="text-[1.625rem] leading-8 font-medium tracking-[-0.018em] text-fg">
        What’s next?
      </h1>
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
