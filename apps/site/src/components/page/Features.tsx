import { Check, Circle, ChevronDown, GitBranch, Github, Terminal } from "@mynaui/icons-react";
import { BrandLogo } from "@web/components/ui/BrandLogo";
import { useState, type ReactNode } from "react";
import { Bot, agents, type Name } from "@/components/Bot";
import { REPO_URL } from "@/lib/download";
import { useReveal } from "@/lib/motion";

function Feature({
  title,
  copy,
  children,
}: {
  readonly title: string;
  readonly copy: ReactNode;
  readonly children: ReactNode;
}) {
  const scope = useReveal<HTMLElement>(
    "h2, :scope > div > p:not(.note), .sample, .twig, .issues > div",
  );
  return (
    <section className="row" ref={scope}>
      <div>
        <h2>scuttle/{title}</h2>
        <p>{copy}</p>
      </div>
      <div className="sample">{children}</div>
    </section>
  );
}

function Agents() {
  const [current, setCurrent] = useState<Name>("Ada");
  return (
    <>
      <div className="line choices" role="group" aria-label="Example bots">
        {(["Ada", "Finn", "Pip"] as const).map((name) => (
          <button
            key={name}
            type="button"
            className="line"
            aria-pressed={name === current}
            onClick={() => setCurrent(name)}
          >
            <Bot name={name} />
            {name}
          </button>
        ))}
      </div>
      <p aria-live="polite" className="note" key={current}>
        {agents[current].note}
      </p>
    </>
  );
}

function Workers() {
  const [open, setOpen] = useState(true);
  return (
    <div className="sample-box">
      <button
        type="button"
        className="line peek"
        aria-expanded={open}
        aria-controls="output"
        onClick={() => setOpen(!open)}
      >
        <Terminal aria-hidden="true" />
        <code>SHOP-1</code>Test CSV export
        <ChevronDown aria-hidden="true" className="ml-auto" />
      </button>
      <div className="fold" id="output" aria-hidden={!open}>
        <div className="overflow-hidden">
          <div className="output">
            <span> $ bun test export.test.ts</span>
            <br />
            <Check aria-hidden="true" /> escapes embedded quotes
            <br />
            <Check aria-hidden="true" /> preserves empty fields
          </div>
        </div>
      </div>
    </div>
  );
}

const providers = [
  { brand: "claude", label: "Claude Code" },
  { brand: "codex", label: "Codex" },
  { brand: "opencode", label: "OpenCode" },
  { brand: "copilot", label: "GitHub Copilot" },
] as const;

function Stack() {
  const [selected, choose] = useState<(typeof providers)[number]>(providers[0]);
  return (
    <>
      <div className="line choices" role="group" aria-label="Example coding provider">
        {providers.map((provider) => (
          <button
            className="line"
            type="button"
            key={provider.brand}
            aria-label={provider.label}
            aria-pressed={selected === provider}
            onClick={() => choose(provider)}
          >
            <BrandLogo brand={provider.brand} className="size-5" />
          </button>
        ))}
      </div>
      <div className="line assignment" aria-live="polite">
        Coding <span aria-hidden="true" />
        <strong key={selected.brand}>{selected.label}</strong>
      </div>
    </>
  );
}

export const Features = () => (
  <div className="features">
    <Feature
      title="bots"
      copy="Give a bot a name, a model and instructions. It remembers what it learns across tasks."
    >
      <Agents />
    </Feature>
    <Feature
      title="workers"
      copy={
        <>
          Type <code>/go</code> to let a bot delegate a task. Peek at each worker’s live output from
          the same thread.
        </>
      }
    >
      <Workers />
    </Feature>
    <Feature
      title="worktrees"
      copy="Give each worker its own Git worktree. Two workers can edit the same file on separate branches."
    >
      <div className="tree">
        <div className="line">
          <GitBranch aria-hidden="true" />
          main
        </div>
        {["export-api", "export-ui"].map((branch, i) => (
          <div key={branch} className="line twig">
            <Bot name={i === 0 ? "Finn" : "Pip"} />
            {branch}
            <span className="ml-auto">SHOP-{i + 1}</span>
          </div>
        ))}
      </div>
    </Feature>
    <Feature
      title="issues"
      copy={
        <>
          Connect <a href={`${REPO_URL}#issues`}>GitHub</a> to import open issues. Scuttle reads
          updates from GitHub and leaves the originals untouched.
        </>
      }
    >
      <div className="issues">
        <div className="line">
          <Github aria-hidden="true" />
          shop{" "}
          <span className="ml-auto line">
            <Check aria-hidden="true" />
            Synced
          </span>
        </div>
        {["Export orders as CSV", "Filter orders by date"].map((title, i) => (
          <div key={title} className="line">
            <Circle aria-hidden="true" /> {title} <span className="ml-auto">#{42 - i}</span>
          </div>
        ))}
      </div>
    </Feature>
    <Feature
      title="model-stack"
      copy="Choose a model and effort for each role. Leave a role unassigned to use the bot’s own model."
    >
      <Stack />
    </Feature>
  </div>
);
