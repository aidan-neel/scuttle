import { ArrowUpRight } from "@mynaui/icons-react";
import { ScuttleMark } from "@web/components/ui/ScuttleLogo";
import { lazy, Suspense } from "react";
import { Crest } from "@/components/page/Crest";
import { PlatformPicker } from "@/components/page/Download";
import { REPO_URL, RELEASES_URL, VERSION, type Platform } from "@/lib/download";

const HeroDemo = lazy(() => import("@/components/demo/HeroDemo"));

export function App({ platform }: { readonly platform: Platform }) {
  return (
    <div className="landing">
      <nav aria-label="Main">
        <a className="brand" href="/">
          <ScuttleMark className="size-7" />
          scuttle
        </a>
        <span aria-hidden>/</span>
        <a href={REPO_URL}>github</a>
        <span aria-hidden>/</span>
        <a href={`${REPO_URL}#readme`}>docs</a>
        <span aria-hidden>/</span>
        <a href="#download">download</a>
        <a className="release" href={RELEASES_URL}>
          {VERSION}
          <ArrowUpRight size={14} />
        </a>
      </nav>
      <main>
        <header>
          <Crest />
          <div className="intro">
            <h1>
              Bring your own harness, <span>with Bots.</span>
            </h1>
            <p>
              Bots are named agents with their own model, instructions and memory. Run them on{" "}
              <a href="https://claude.com/product/claude-code">Claude Code</a>,{" "}
              <a href="https://openai.com/codex/">Codex</a> and{" "}
              <a href="https://opencode.ai/">OpenCode</a>, side by side in one local-first
              workspace.
            </p>
          </div>
          <PlatformPicker initial={platform} />
        </header>
        <Suspense fallback={<div className="demo" />}>
          <HeroDemo />
        </Suspense>
      </main>
    </div>
  );
}
