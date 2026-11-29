import { Download } from "@mynaui/icons-react";
import type { CSSProperties } from "react";

import { AsciiScramble } from "@/components/ascii/AsciiScramble";
import { InstallStrip } from "@/components/page/InstallStrip";
import { GitHubMark } from "@/components/shell/GitHubMark";
import { DOWNLOAD_LABELS, installTargetFor, RELEASES_URL, REPO_URL } from "@/lib/download";
import type { Platform } from "@/lib/download";

const LEAD = "Scuttle runs your coding agents.";
const FOLLOW = "Local-first on your machine, across web and desktop.";

const rise = (order: number): CSSProperties & Record<"--d", number> => ({ "--d": order });

export const Hero = ({ platform }: { readonly platform: Platform }) => (
  <section className="site-hero" aria-labelledby="site-title">
    <h1 id="site-title" className="site-headline">
      <AsciiScramble text={LEAD} className="site-headline-lead" delay={0.08} />{" "}
      <AsciiScramble text={FOLLOW} delay={0.08} order={LEAD.length} />
    </h1>
    <div className="site-actions hero-rise" style={rise(0)}>
      <a href={RELEASES_URL} className="site-button site-button-primary focus-ring">
        <Download className="size-3.5" />
        {DOWNLOAD_LABELS[platform]}
      </a>
      <a href={REPO_URL} className="site-button site-button-quiet focus-ring">
        <GitHubMark className="size-3.5" />
        View on GitHub
      </a>
    </div>
    <div className="hero-rise max-w-full" style={rise(1)}>
      <InstallStrip initial={installTargetFor(platform)} />
    </div>
  </section>
);
