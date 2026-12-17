import {
  ArrowUp,
  Dots,
  EditOne,
  Microphone,
  PanelLeft,
  PanelRight,
  Plus,
  Search,
} from "@mynaui/icons-react";
import { ScuttleMark } from "@web/components/ui/ScuttleLogo";
import { Bot } from "@/components/Bot";
import { Bar, Row } from "./stage/kit";

export function Sidebar() {
  return (
    <>
      <div className="line identity">
        <ScuttleMark className="ss-brand size-6" />
        <strong>scuttle</strong>
        <Search />
        <EditOne />
        <PanelLeft />
      </div>
      <div className="line group-title">
        <Bar w={38} />
        <Plus className="ml-auto" />
        <Dots />
      </div>
      {(["Ada", "Finn", "Pip"] as const).map((name, i) => (
        <Row
          key={name}
          lead={
            <span className="ss-avatar">
              <Bot name={name} size={28} />
            </span>
          }
          title={i === 0 ? "Ada" : <Bar w={i === 1 ? 52 : 37} />}
          selected={i === 0}
          subtitle={<Bar w={i === 0 ? 100 : i === 1 ? 68 : 86} tone={2} />}
        />
      ))}
      <div className="line group-title">
        <Bar w={52} />
        <Plus className="ml-auto" />
        <Dots />
      </div>
      {[94, 74, 118, 92, 100, 82, 111, 94].map((w, i) => (
        <div className="line recent" key={i}>
          <Bar w={w} tone={2} />
          <Bar w={18} tone={1} />
        </div>
      ))}
    </>
  );
}

export const TabBar = () => (
  <>
    <span className="line current">
      <Bot name="Ada" size={20} />
      Ada
    </span>
    <Plus />
    <PanelRight className="ml-auto" />
    <Dots />
  </>
);

export const Composer = () => (
  <div className="composer">
    <Bar w={178} h={7} />
    <div className="line">
      <Plus />
      <Microphone className="ml-auto" />
      <ArrowUp />
    </div>
  </div>
);
