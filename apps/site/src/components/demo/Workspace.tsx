import {
  ArrowUp,
  CogOne,
  Dots,
  EditOne,
  ListCheck,
  Microphone,
  PanelLeft,
  PanelRight,
  Plus,
  Search,
  Spinner,
  User,
} from "@mynaui/icons-react";
import { BrandLogo } from "@web/components/ui/BrandLogo";
import { ScuttleMark } from "@web/components/ui/ScuttleLogo";
import type { ReactNode } from "react";
import { Bot } from "@/components/Bot";

const threads = [
  ["Fix flaky checkout test", "3h"],
  ["Paginate the orders table", "5h"],
  ["Dark mode tokens", "1d"],
  ["Bump Effect to 4.1", "2d"],
  ["Retry failed webhooks", "3d"],
] as const;

export function Sidebar({ working }: { readonly working: boolean }) {
  return (
    <aside className="side">
      <div className="side-top">
        <ScuttleMark className="size-[22px]" />
        <Search className="ml-auto" />
        <EditOne />
        <PanelLeft />
      </div>
      <Section title="Agents" />
      <AgentRow
        name="Ada"
        selected
        status={working ? <Working /> : "now"}
        summary={working ? "Export orders as CSV" : "Opened #48"}
      />
      <AgentRow name="Finn" status="2h" summary="Reviewed #47" />
      <AgentRow name="Pip" status="1d" summary="Drafted the release notes" />
      <Section title="Threads" />
      {threads.map(([title, age]) => (
        <div className="recent" key={title}>
          <span>{title}</span>
          <span className="age">{age}</span>
        </div>
      ))}
      <div className="side-foot">
        <User />
        <ListCheck className="ml-auto" />
        <CogOne />
      </div>
    </aside>
  );
}

function Section({ title }: { readonly title: string }) {
  return (
    <div className="section">
      {title}
      <Plus className="ml-auto" />
      <Dots />
    </div>
  );
}

function AgentRow({
  name,
  status,
  summary,
  selected,
}: {
  readonly name: "Ada" | "Finn" | "Pip";
  readonly status: ReactNode;
  readonly summary: string;
  readonly selected?: boolean;
}) {
  return (
    <div className="agent" data-selected={selected || undefined}>
      <Bot name={name} size={30} />
      <span className="agent-name">{name}</span>
      <span className="agent-status">{status}</span>
      <span className="agent-summary">{summary}</span>
    </div>
  );
}

const Working = () => (
  <span className="working">
    <Spinner className="spin" />
    Working
  </span>
);

export function TabStrip({ elapsed }: { readonly elapsed: string | null }) {
  return (
    <div className="tabs">
      <span className="tab">
        <Bot name="Ada" size={16} />
        Ada
        {elapsed && <span className="tab-time">{elapsed}</span>}
      </span>
      <Plus />
      <PanelRight className="ml-auto" />
      <Dots />
    </div>
  );
}

export function Composer({ running }: { readonly running: boolean }) {
  return (
    <div className="dock">
      <div className="composer">
        <Plus />
        <span className="placeholder">Message Ada, / for commands, @ for context</span>
        <Microphone className="ml-auto" />
        <span className="send" data-running={running || undefined}>
          {running ? <span className="stop" /> : <ArrowUp />}
        </span>
      </div>
      <div className="model">
        <BrandLogo brand="claude" className="size-3.5" />
        Claude Opus 5.5 <span>High</span>
      </div>
    </div>
  );
}
