import { Terminal as TerminalIcon } from "@mynaui/icons-react";
import { type Brand, BrandLogo } from "@/components/ui/BrandLogo.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils.ts";

const HARNESS_BRANDS: Readonly<Record<string, Brand>> = {
  claude: "claude",
  codex: "codex",
  antigravity: "antigravity",
  muse: "muse",
  opencode: "opencode",
  devin: "devin",
  "mistral-vibe": "mistral-vibe",
};

export function HarnessMark({
  harnessId,
  className,
}: {
  readonly harnessId: string;
  readonly className?: string;
}) {
  const brand = HARNESS_BRANDS[harnessId];
  return brand === undefined ? (
    <Icon icon={TerminalIcon} className={cn("size-4 shrink-0 text-fg-muted", className)} />
  ) : (
    <BrandLogo brand={brand} className={cn("size-4", className)} />
  );
}
