import type { ForgeKind } from "@scuttle/contracts";
import { BRAND_ICONS } from "@/components/ui/brandIcons.ts";
import { cn } from "@/lib/utils";

const LOGOS: Record<
  ForgeKind,
  { readonly title: string; readonly path: string; readonly fill: string }
> = {
  github: { title: BRAND_ICONS.github.title, path: BRAND_ICONS.github.path, fill: "currentColor" },
  gitlab: {
    title: BRAND_ICONS.gitlab.title,
    path: BRAND_ICONS.gitlab.path,
    fill: `#${BRAND_ICONS.gitlab.hex}`,
  },
};

export const FORGE_NAME: Record<ForgeKind, string> = { github: "GitHub", gitlab: "GitLab" };

export function ForgeLogo({
  forge,
  className,
}: {
  readonly forge: ForgeKind;
  readonly className?: string;
}) {
  const logo = LOGOS[forge];
  return (
    <svg
      role="img"
      viewBox="0 0 24 24"
      aria-label={logo.title}
      className={cn("shrink-0 text-fg", className)}
    >
      <path d={logo.path} fill={logo.fill} />
    </svg>
  );
}
