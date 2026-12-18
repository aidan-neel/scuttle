import { PauseSolid, PlaySolid } from "@mynaui/icons-react";
import { Button } from "@web/components/ui/Button";
import { useEffect, useRef, useState } from "react";
import { useStill, useVisible } from "@/lib/motion";
import { beats, DarkHero, poster } from "./stage";
import "@/styles/demo.css";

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
      {!still && (
        <Button
          className="playback"
          size="icon"
          variant="quiet"
          aria-label={playing ? "Pause demo" : "Play demo"}
          onClick={() => play(!playing)}
        >
          {playing ? <PauseSolid /> : <PlaySolid />}
        </Button>
      )}
    </figure>
  );
}
