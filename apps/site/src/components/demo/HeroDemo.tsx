import { Tabs } from "@base-ui/react/tabs";
import { PauseSolid, PlaySolid } from "@mynaui/icons-react";
import { Button } from "@web/components/ui/Button";
import { useEffect, useRef, useState } from "react";
import { useStill, useVisible } from "@/lib/motion";
import { beats, DarkHero, poster } from "./stage";
import "@/styles/demo.css";

const chapters = [
  ["Dispatch", "Ada receives a /go prompt to export orders as CSV.", 0],
  ["Worktrees", "Two workers start on separate API and UI worktrees.", 2],
  ["Diff", "The workers finish adding CSV export to Orders.", 5],
  ["Pull request", "Ada opens pull request #48.", poster],
] as const;

export default function HeroDemo() {
  const still = useStill();
  return <Player key={String(still)} still={still} />;
}

function Player({ still }: { still: boolean }) {
  const container = useRef<HTMLElement>(null);
  const visible = useVisible(container);
  const [playing, play] = useState(!still);
  const [beat, seek] = useState(still ? poster : 0);
  const current = beats[beat] ?? beats[0];
  const running = playing && visible;
  useEffect(() => {
    if (!running) return;
    const timer = window.setTimeout(() => seek((beat + 1) % beats.length), current.wait);
    return () => window.clearTimeout(timer);
  }, [beat, current.wait, running]);

  return (
    <figure className="demo" ref={container} data-running={running}>
      <figcaption className="sr-only">
        Scuttle demo. Ada delegates a CSV export to two workers and opens a pull request.
      </figcaption>
      <DarkHero beat={beat} still={still} />
      <Tabs.Root
        value={current.tab}
        onValueChange={(value) => {
          const chapter = chapters.find((_, index) => index === value);
          if (chapter) {
            play(false);
            seek(chapter[2]);
          }
        }}
      >
        <div className="transport">
          {!still && (
            <Button
              size="icon"
              variant="quiet"
              aria-label={playing ? "Pause demo" : "Play demo"}
              onClick={() => play(!playing)}
            >
              {playing ? <PauseSolid /> : <PlaySolid />}
            </Button>
          )}
          <Tabs.List aria-label="Demo playback">
            {chapters.map(([title], i) => (
              <Tabs.Tab key={title} value={i}>
                <span aria-hidden>0{i + 1}</span>
                {title}
              </Tabs.Tab>
            ))}
            <Tabs.Indicator />
          </Tabs.List>
        </div>
        {chapters.map(([title, description], i) => (
          <Tabs.Panel key={title} value={i} className="sr-only" tabIndex={-1}>
            {description}
          </Tabs.Panel>
        ))}
      </Tabs.Root>
    </figure>
  );
}
