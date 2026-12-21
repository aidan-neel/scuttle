import { Terminal } from "@mynaui/icons-react";
import type { ProviderKind } from "@scuttle/contracts";
import { BRAND_ICONS } from "@/components/ui/brandIcons.ts";
import antigravitySvg from "@/assets/antigravity.svg";
import devinSvg from "@/assets/devin.svg";
import mistralVibeSvg from "@/assets/mistral-vibe.svg";
import museSvg from "@/assets/muse.svg";
import { cn } from "@/lib/utils";

export type Brand = ProviderKind;

const IMAGE_BRANDS = {
  antigravity: { src: antigravitySvg, alt: "Antigravity" },
  devin: { src: devinSvg, alt: "Devin" },
  "mistral-vibe": { src: mistralVibeSvg, alt: "Mistral Vibe" },
  muse: { src: museSvg, alt: "Muse Code" },
};

interface SinglePathBrand {
  readonly title: string;
  readonly viewBox: string;
  readonly fill: string;
  readonly path: string;
}

const SINGLE_PATH_BRANDS: Record<"claude" | "codex" | "copilot" | "cursor", SinglePathBrand> = {
  claude: {
    title: BRAND_ICONS.claude.title,
    viewBox: "0 0 24 24",
    fill: `#${BRAND_ICONS.claude.hex}`,
    path: BRAND_ICONS.claude.path,
  },
  codex: {
    title: "Codex",
    viewBox: "0 0 24 24",
    fill: "var(--color-fg)",
    path: "M22.282 9.821a5.985 5.985 0 0 0-.516-4.91 6.046 6.046 0 0 0-6.51-2.9A6.065 6.065 0 0 0 4.981 4.18a5.985 5.985 0 0 0-3.998 2.9 6.046 6.046 0 0 0 .743 7.097 5.98 5.98 0 0 0 .51 4.911 6.051 6.051 0 0 0 6.515 2.9A5.985 5.985 0 0 0 13.26 24a6.056 6.056 0 0 0 5.772-4.206 5.99 5.99 0 0 0 3.997-2.9 6.056 6.056 0 0 0-.747-7.073zM13.26 22.43a4.476 4.476 0 0 1-2.876-1.04l.141-.081 4.779-2.758a.795.795 0 0 0 .392-.681v-6.737l2.02 1.168a.071.071 0 0 1 .038.052v5.583a4.504 4.504 0 0 1-4.494 4.494zM3.6 18.304a4.47 4.47 0 0 1-.535-3.014l.142.085 4.783 2.759a.771.771 0 0 0 .78 0l5.843-3.369v2.332a.08.08 0 0 1-.033.062L9.74 19.95a4.5 4.5 0 0 1-6.14-1.646zM2.34 7.896a4.485 4.485 0 0 1 2.366-1.973V11.6a.766.766 0 0 0 .388.676l5.815 3.355-2.02 1.168a.076.076 0 0 1-.071 0l-4.83-2.786A4.504 4.504 0 0 1 2.34 7.872zm16.597 3.855l-5.833-3.387L15.119 7.2a.076.076 0 0 1 .071 0l4.83 2.791a4.494 4.494 0 0 1-.676 8.105v-5.678a.79.79 0 0 0-.407-.667zm2.01-3.023l-.141-.085-4.774-2.782a.776.776 0 0 0-.785 0L9.409 9.23V6.897a.066.066 0 0 1 .028-.061l4.83-2.787a4.5 4.5 0 0 1 6.68 4.66zm-12.64 4.135l-2.02-1.164a.08.08 0 0 1-.038-.057V6.075a4.5 4.5 0 0 1 7.375-3.453l-.142.08L8.704 5.46a.795.795 0 0 0-.393.681zm1.097-2.365l2.602-1.5 2.607 1.5v2.999l-2.597 1.5-2.607-1.5Z",
  },
  cursor: {
    title: "Grok Build",
    viewBox: "0 0 24 24",
    fill: "var(--color-fg)",
    path: "M9.27 15.29l7.978-5.897c.391-.29.95-.177 1.137.272.98 2.369.542 5.215-1.41 7.169-1.951 1.954-4.667 2.382-7.149 1.406l-2.711 1.257c3.889 2.661 8.611 2.003 11.562-.953 2.341-2.344 3.066-5.539 2.388-8.42l.006.007c-.983-4.232.242-5.924 2.75-9.383.06-.082.12-.164.179-.248l-3.301 3.305v-.01L9.267 15.292M7.623 16.723c-2.792-2.67-2.31-6.801.071-9.184 1.761-1.763 4.647-2.483 7.166-1.425l2.705-1.25a7.808 7.808 0 00-1.829-1A8.975 8.975 0 005.984 5.83c-2.533 2.536-3.33 6.436-1.962 9.764 1.022 2.487-.653 4.246-2.34 6.022-.599.63-1.199 1.259-1.682 1.925l7.62-6.815",
  },
  copilot: {
    title: BRAND_ICONS.githubcopilot.title,
    viewBox: "0 0 24 24",
    fill: "var(--color-fg-secondary)",
    path: BRAND_ICONS.githubcopilot.path,
  },
};

export function BrandLogo({
  brand,
  className,
}: {
  readonly brand: Brand;
  readonly className?: string | undefined;
}) {
  if (
    brand === "antigravity" ||
    brand === "devin" ||
    brand === "mistral-vibe" ||
    brand === "muse"
  ) {
    return (
      <img
        {...IMAGE_BRANDS[brand]}
        draggable={false}
        className={cn("shrink-0 object-contain select-none", className)}
      />
    );
  }

  if (brand === "fx") {
    return <Terminal role="img" aria-label="fx.sh" className={cn("shrink-0", className)} />;
  }

  if (brand === "opencode") {
    return (
      <svg
        role="img"
        aria-label="OpenCode"
        viewBox="-4 0 40 40"
        fill="none"
        className={cn("shrink-0", className)}
      >
        <path d="M24 32H8V16H24V32Z" fill="var(--color-fg-faint)" />
        <path d="M24 8H8V32H24V8ZM32 40H0V0H32V40Z" fill="var(--color-fg)" />
      </svg>
    );
  }

  const { title, viewBox, fill, path } = SINGLE_PATH_BRANDS[brand];
  return (
    <svg
      role="img"
      aria-label={title}
      viewBox={viewBox}
      fill={fill}
      className={cn("shrink-0", className)}
    >
      <path d={path} />
    </svg>
  );
}
