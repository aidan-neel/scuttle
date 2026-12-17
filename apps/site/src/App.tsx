import { ArrowUpRight } from "@mynaui/icons-react";
import { ScuttleMark } from "@web/components/ui/ScuttleLogo";
import { useState } from "react";
import { HeroDemo } from "@/components/demo/HeroDemo";
import { Crest } from "@/components/page/Crest";
import { Download, PlatformPicker } from "@/components/page/Download";
import { Features } from "@/components/page/Features";
import { Numbers } from "@/components/page/Numbers";
import { REPO_URL, RELEASES_URL, VERSION, type Platform } from "@/lib/download";
import { useReveal } from "@/lib/motion";

export function App({ platform: initial }: { readonly platform: Platform }) {
  const [platform, onChange] = useState(initial);
  const intro = useReveal<HTMLDivElement>(":scope > *");
  return (
    <>
      <nav aria-label="Main">
        <a className="brand" href="/" aria-current="page">
          <ScuttleMark className="size-7" />
          scuttle
        </a>
        <span aria-hidden="true">/</span>
        <a href={REPO_URL}>github</a>
        <span aria-hidden="true">/</span>
        <a href={`${REPO_URL}#readme`}>docs</a>
        <span aria-hidden="true">/</span>
        <a href="#download">download</a>
        <a className="release" href={RELEASES_URL}>
          {VERSION}
          <ArrowUpRight size={14} />
        </a>
      </nav>
      <main>
        <header>
          <Crest />
          <div className="intro" ref={intro}>
            <h1>
              Run coding agents <br />
              in parallel.
            </h1>
            <p>
              We built Scuttle to run{" "}
              <a href="https://claude.com/product/claude-code">Claude Code</a>,{" "}
              <a href="https://openai.com/codex/">Codex</a> and{" "}
              <a href="https://opencode.ai/">OpenCode</a> in one local-first workspace.
            </p>
            <div>
              <PlatformPicker platform={platform} onChange={onChange} />
            </div>
          </div>
        </header>
        <HeroDemo />
        <Features />
        <Numbers />
        <Download platform={platform} onChange={onChange} />
      </main>
      <footer>
        <ScuttleMark className="size-6" />
        scuttle <a href="#root">Back to top</a>
      </footer>
    </>
  );
}
