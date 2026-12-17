import {
  ArrowUp,
  ChevronDown,
  Cog,
  Dots,
  EditOne,
  GitBranch,
  GitPullRequest,
  ListCheck,
  Microphone,
  Monitor,
  PanelLeftSolid,
  PanelRight,
  Plus,
  Search,
} from "@mynaui/icons-react";
import { BrandLogo } from "@web/components/ui/BrandLogo";
import { ScuttleMark } from "@web/components/ui/ScuttleLogo";
import { Bot, agents } from "@/components/Bot";

export function Sidebar({ done }: { readonly done: boolean }) {
  return (
    <div className="sidebar">
      <div className="line">
        <ScuttleMark className="size-6" />
        <strong className="mr-auto text-base">scuttle</strong>
        <Search />
        <EditOne />
        <PanelLeftSolid />
      </div>
      <div className="line group-title">
        Bots
        <Plus className="ml-auto" />
        <Dots />
      </div>
      {(["Ada", "Finn", "Pip"] as const).map((name) => (
        <div key={name} className={`line bot ${name === "Ada" ? "selected" : ""}`}>
          <Bot name={name} size={29} />
          <div>
            <strong>{name}</strong>
            <div>{agents[name].task}</div>
          </div>
          {name === "Ada" && <span className={done ? "online" : "busy"} />}
        </div>
      ))}
      <div className="line group-title">
        Threads
        <Plus className="ml-auto" />
        <Dots />
      </div>
      <div className="line recent">
        Fix checkout tests<span>2h</span>
      </div>
      <div className="line recent">
        Update API docs<span>5h</span>
      </div>
      <div className="line mt-auto">
        <span className="online" />
        Local server
        <ListCheck className="ml-auto" />
        <GitPullRequest />
        <Cog />
      </div>
    </div>
  );
}

export const TabBar = () => (
  <div className="line tab-bar">
    <div className="line">
      <Bot name="Ada" size={19} />
      Ada
    </div>
    <Plus />
    <PanelRight className="ml-auto" />
    <Dots />
  </div>
);

export const Composer = () => (
  <div className="composer">
    <div>
      Message Ada, / for commands, @ for context
      <div className="line mt-3">
        <Plus />
        <Microphone className="ml-auto" />
        <span>
          <ArrowUp />
        </span>
      </div>
    </div>
    <div className="line context">
      <Monitor /> Local <GitBranch className="ml-2" />
      main
      <ChevronDown />
      <BrandLogo className="ml-auto size-3.5" brand="claude" />
      Claude Opus 5.5
      <ChevronDown />
    </div>
  </div>
);
