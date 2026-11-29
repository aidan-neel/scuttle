import { Dots, Plus } from "@mynaui/icons-react";
import { IDENTICON_GRID, identicon } from "@scuttle/shared/identicon";
import { Icon } from "@web/components/ui/Icon.tsx";
import type { UiIcon } from "@web/components/ui/Icon.tsx";
import type { ReactNode } from "react";

const IDENTICON_SIZES = {
  lg: { box: 32, radius: 8 },
  sm: { box: 16, radius: 4 },
} as const;

export const identiconPath = (name: string, box: number) => {
  const { cells } = identicon(name);
  const pad = box * 0.18;
  const cell = (box - pad * 2) / IDENTICON_GRID;
  let path = "";
  for (const [y, row] of cells.entries()) {
    for (const [x, on] of row.entries()) {
      if (on) path += `M${pad + x * cell} ${pad + y * cell}h${cell}v${cell}h${-cell}z`;
    }
  }
  return path;
};

export const ProjectIdenticon = ({
  name,
  size,
  className,
}: {
  readonly name: string;
  readonly size: keyof typeof IDENTICON_SIZES;
  readonly className?: string;
}) => {
  const { box, radius } = IDENTICON_SIZES[size];
  const { background, foreground } = identicon(name);
  return (
    <svg
      viewBox={`0 0 ${box} ${box}`}
      aria-hidden="true"
      className={`shrink-0 ${size === "sm" ? "size-4" : "size-8"} ${className ?? ""}`}
    >
      <rect width={box} height={box} rx={radius} fill={background} />
      <path d={identiconPath(name, box)} fill={foreground} />
    </svg>
  );
};

interface GhostIconProps {
  readonly icon: UiIcon;
  readonly target?: string;
  readonly small?: boolean;
  readonly className?: string;
}

export const GhostIcon = ({ icon, target, small = false, className }: GhostIconProps) => (
  <span
    data-target={target}
    data-cursor={target ? "hand" : undefined}
    className={`demo-press grid shrink-0 place-items-center text-fg-secondary transition-colors duration-100 data-hover:bg-(--wash) data-hover:text-fg ${
      small ? "size-[1.375rem] rounded-chip" : "size-7 rounded-control"
    } ${className ?? ""}`}
  >
    <Icon icon={icon} className={small ? "size-[0.9375rem]" : "size-[1.0625rem]"} />
  </span>
);

export const SectionHeader = ({ children }: { readonly children: ReactNode }) => (
  <div className="flex h-8 items-center gap-0.5 pr-1 pl-2">
    <span className="flex-1 text-button font-medium text-fg-secondary">{children}</span>
    <GhostIcon icon={Plus} small />
    <GhostIcon icon={Dots} small />
  </div>
);
