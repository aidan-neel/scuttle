import {
  Check,
  CheckCircle,
  FileText,
  GitBranch,
  GitPullRequest,
  PauseSolid,
  PlaySolid,
  Refresh,
  Spinner,
} from "@mynaui/icons-react";
import { BrandLogo } from "@web/components/ui/BrandLogo";
import { useInView } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { Bot } from "@/components/Bot";
import { Composer, Sidebar, TabBar } from "@/components/demo/Workspace";
import { useReveal, useStill } from "@/lib/motion";

const scenes = [
  { title: "Dispatch", duration: 1600 },
  { title: "Worktrees", duration: 2100 },
  { title: "Diff", duration: 3000 },
  { title: "Pull request", duration: 0 },
] as const;
const last = scenes.length - 1;

const workers = [
  { key: "SHOP-1", branch: "export-api", brand: "codex", task: "Build CSV endpoint" },
  { key: "SHOP-2", branch: "export-ui", brand: "claude", task: "Add export button" },
] as const;

function Diff({ done }: { readonly done: boolean }) {
  const scope = useReveal<HTMLDivElement>(":scope > div", 0.23);
  return (
    <div className="diff" ref={scope}>
      <div className="line">
        <FileText />
        Orders.tsx<span className="ml-auto success">+2</span>
        <span className="minus">−1</span>
      </div>
      <div className="removed">− &lt;Title&gt;Orders&lt;/Title&gt;</div>
      <div className="added">+ &lt;Title actions=&#123;&lt;ExportCSV /&gt;&#125;&gt;</div>
      <div className="added">+ Orders&lt;/Title&gt;</div>
      {done && (
        <div className="line result">
          <GitPullRequest />
          PR #48 <span>Export orders as CSV</span>
          <CheckCircle className="ml-auto success" />
          <span className="success">Checks passed</span>
        </div>
      )}
    </div>
  );
}

function Worktrees() {
  const scope = useReveal<HTMLDivElement>(":scope > div", 0.32);
  return (
    <div className="activity" ref={scope}>
      {workers.map(({ key, branch }) => (
        <div className="line" key={key}>
          <GitBranch /> {branch} <span className="ml-auto success">Created</span>
        </div>
      ))}
      <div>Reading Orders.tsx and preparing the CSV route…</div>
    </div>
  );
}

function Transcript({ scene }: { readonly scene: number }) {
  const done = scene === last;
  const scope = useReveal<HTMLDivElement>(".prompt, .reply p, .worker", 0.18);
  return (
    <div className="workspace" aria-hidden="true">
      <Sidebar done={done} />
      <div className="thread">
        <TabBar />
        <div className="conversation" ref={scope}>
          <div className="prompt">
            <span>/go</span> Add CSV export to the orders page.
          </div>
          <div className="reply">
            <Bot name="Ada" />
            <div>
              <p>
                {scene === 0
                  ? "I’ll split the API and UI work between two workers."
                  : "I split the API and UI changes into separate worktrees."}
              </p>
              {workers.map(({ key, branch, brand, task }, index) => (
                <div className="line worker" key={key}>
                  <BrandLogo brand={brand} className="size-4" />
                  <span>{key}</span>
                  {task}
                  <div className="line ml-auto">
                    {scene > 1 && (
                      <>
                        <GitBranch />
                        {branch}
                      </>
                    )}
                  </div>
                  {done || (index === 0 && scene === 2) ? (
                    <Check className="success" />
                  ) : (
                    <Spinner className="working" />
                  )}
                </div>
              ))}
              {scene === 1 && <Worktrees />}
              {scene >= 2 && <Diff done={done} />}
            </div>
          </div>
        </div>
        <Composer />
      </div>
    </div>
  );
}

export function HeroDemo() {
  const still = useStill();
  const container = useRef<HTMLElement>(null);
  const visible = useInView(container, { amount: 0.25 });
  const [scene, setScene] = useState(still ? last : 0);
  const [playing, setPlaying] = useState(!still);
  const done = scene === last;
  const running = playing && !done && !still;

  useEffect(() => {
    if (!running || !visible) return;
    const timer = window.setTimeout(() => setScene(scene + 1), scenes[scene]?.duration);
    return () => window.clearTimeout(timer);
  }, [scene, running, visible]);

  return (
    <figure ref={container} className="demo" data-running={running && visible}>
      <figcaption className="sr-only">
        Scuttle demo. Ada uses two workers to add CSV export in separate Git worktrees, then opens a
        pull request with passing checks.
      </figcaption>
      <Transcript scene={scene} />
      <div className="transport" role="group" aria-label="Demo playback">
        {!still && (
          <button
            type="button"
            aria-label={done ? "Replay demo" : running ? "Pause demo" : "Play demo"}
            onClick={() => {
              if (done) setScene(0);
              setPlaying(!running);
            }}
          >
            {done ? <Refresh /> : running ? <PauseSolid /> : <PlaySolid />}
          </button>
        )}
        {scenes.map(({ title }, index) => (
          <button
            key={title}
            type="button"
            aria-pressed={scene === index}
            onClick={() => {
              setScene(index);
              setPlaying(false);
            }}
          >
            <span aria-hidden="true">0{index + 1}</span>
            {title}
            {index === scene && <i />}
          </button>
        ))}
      </div>
    </figure>
  );
}
