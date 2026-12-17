import { Check, GitBranch, GitPullRequest, Spinner } from "@mynaui/icons-react";
import { BrandLogo } from "@web/components/ui/BrandLogo";
import { Bot } from "@/components/Bot";
import { Composer, Sidebar, TabBar } from "../Workspace";
import { Collapse, Row, Stage, Window } from "./kit";
import "./hero.css";

export const beats = [
  { mark: "dispatch", wait: 1450, tab: 0 },
  { mark: "api", wait: 740, tab: 1 },
  { mark: "worktrees", wait: 1950, tab: 1 },
  { mark: "diff", wait: 1050, tab: 2 },
  { mark: "export", wait: 1050, tab: 2 },
  { mark: "ready", wait: 1300, tab: 2 },
  { mark: "pull-request", wait: 2450, tab: 3 },
  { mark: "reset", wait: 680, tab: 3 },
] as const;
export const poster = 6;

function Mark({ ready }: { ready: boolean }) {
  return (
    <span className="mark" data-ready={ready || undefined}>
      <Spinner />
      <Check />
    </span>
  );
}

export function DarkHero({ beat, still }: { beat: number; still: boolean }) {
  return (
    <Stage mark={beats[beat]?.mark ?? "dispatch"} still={still}>
      <Window sidebar={<Sidebar />} toolbar={<TabBar />}>
        <div className="prompt">
          <span>/go</span> Export orders as CSV
        </div>
        <div className="line reply">
          <Bot name="Ada" size={24} />
          Two workers, separate worktrees.
        </div>
        <div className="progress" data-exit={beat === 7 || undefined}>
          {(["codex", "claude"] as const).map((brand, i) => (
            <Collapse key={brand} open={beat > i}>
              <Row
                lead={<BrandLogo brand={brand} className="size-4" />}
                title={
                  <span className="line branch">
                    <GitBranch /> {i === 0 ? "export-api" : "export-ui"}
                  </span>
                }
                meta={<Mark ready={beat >= (i === 0 ? 3 : 5)} />}
              />
            </Collapse>
          ))}
          <Collapse open={beat >= 3}>
            <div className="diff">
              <div className="removed">
                <span>− &lt;Orders /&gt;</span>
              </div>
              <div className="added" data-on={beat >= 4}>
                <span>+ &lt;Orders export=&#123;toCSV&#125; /&gt;</span>
              </div>
            </div>
          </Collapse>
          <Collapse open={beat >= poster}>
            <div className="line result">
              <GitPullRequest /> Pull request #48 opened <Check className="ml-auto" />
            </div>
          </Collapse>
        </div>
        <Composer />
      </Window>
    </Stage>
  );
}
