import { ChevronRight } from "@mynaui/icons-react";
import type { ReactNode } from "react";
import { Bot } from "@/components/Bot";
import { Composer, Sidebar, TabStrip } from "../Workspace";
import { Collapse, Stage } from "./kit";
import "./hero.css";

export const beats = [
  { mark: "sent", wait: 1000, elapsed: "2s" },
  { mark: "reply", wait: 1500, elapsed: "6s" },
  { mark: "crew", wait: 1600, elapsed: "41s" },
  { mark: "crew-busy", wait: 1400, elapsed: "2m 10s" },
  { mark: "done", wait: 1300, elapsed: "3m 44s" },
  { mark: "pull-request", wait: 3000, elapsed: "3m 52s" },
  { mark: "reset", wait: 700, elapsed: "3m 52s" },
] as const;
export const poster = 5;
const reset = beats.length - 1;

export function DarkHero({ beat, still }: { beat: number; still: boolean }) {
  const current = beats[beat] ?? beats[0];
  const running = beat < poster;
  const shown = (from: number) => beat >= from && beat !== reset;
  return (
    <Stage mark={current.mark} still={still}>
      <div className="window">
        <Sidebar working={running} />
        <div className="canvas">
          <TabStrip elapsed={running ? current.elapsed : null} />
          <div className="thread">
            <div className="divider">Today 9:41 AM</div>
            <Collapse open={shown(0)}>
              <div className="prompt">
                <span className="command">/go</span> Export orders as CSV
              </div>
            </Collapse>
            <Collapse open={shown(1)}>
              <div className="progress">
                {running ? "Working for" : "Worked for"} {current.elapsed}
                <ChevronRight />
              </div>
              <Reply>
                I&apos;ll split this between two workers: one on the API, one on the UI.
              </Reply>
            </Collapse>
            <Collapse open={shown(2)}>
              <div className="crew" data-done={beat >= 4 || undefined}>
                <span>
                  <b>SCUT-12</b>, <b>SCUT-13</b> working
                </span>
                <span>SCUT-12 and SCUT-13 finished, worked for 3m 41s</span>
              </div>
            </Collapse>
            <Collapse open={shown(poster)}>
              <Reply>
                Opened <b>#48</b>. Orders export to CSV from the API and the table, and the tests
                pass.
              </Reply>
            </Collapse>
          </div>
          <Composer running={running} />
        </div>
      </div>
    </Stage>
  );
}

function Reply({ children }: { readonly children: ReactNode }) {
  return (
    <div className="reply">
      <Bot name="Ada" size={20} />
      <p>{children}</p>
    </div>
  );
}
