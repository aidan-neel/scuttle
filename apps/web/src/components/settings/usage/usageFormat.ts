import type { ProviderKind, UsageRange } from "@scuttle/contracts";

export const PROVIDER_META: Record<
  ProviderKind,
  { readonly label: string; readonly color: string }
> = {
  claude: { label: "Claude Code", color: "var(--usage-claude)" },
  antigravity: { label: "Antigravity", color: "var(--usage-antigravity)" },
  codex: { label: "Codex", color: "var(--usage-codex)" },
  opencode: { label: "OpenCode", color: "var(--usage-opencode)" },
  fx: { label: "fx.sh", color: "var(--color-fg-secondary)" },
  copilot: { label: "GitHub Copilot", color: "var(--usage-copilot)" },
  muse: { label: "Muse Code", color: "var(--usage-muse)" },
  cursor: { label: "Grok Build", color: "var(--usage-cursor)" },
  devin: { label: "Devin", color: "var(--usage-devin)" },
  "mistral-vibe": { label: "Mistral Vibe", color: "var(--usage-mistral-vibe)" },
};

export const RANGE_OPTIONS: ReadonlyArray<{ readonly value: UsageRange; readonly label: string }> =
  [
    { value: "24h", label: "24h" },
    { value: "7d", label: "7d" },
    { value: "30d", label: "30d" },
    { value: "90d", label: "90d" },
  ];

export const formatTokens = (count: number): string => {
  if (!Number.isFinite(count) || count <= 0) return "0";
  if (count >= 1_000_000_000) {
    const val = count / 1_000_000_000;
    return `${val >= 100 ? Math.round(val) : val >= 10 ? val.toFixed(1) : val.toFixed(2).replace(/\.00$/, "")}B`;
  }
  if (count >= 1_000_000) {
    const val = count / 1_000_000;
    return `${
      val >= 100
        ? Math.round(val)
        : val >= 10
          ? val.toFixed(1).replace(/\.0$/, "")
          : val
              .toFixed(2)
              .replace(/\.00$/, "")
              .replace(/(\.\d)0$/, "$1")
    }M`;
  }
  if (count >= 1_000) {
    const val = count / 1_000;
    return `${val >= 100 ? Math.round(val) : val.toFixed(1).replace(/\.0$/, "")}k`;
  }
  return Math.round(count).toLocaleString();
};

export const formatAxisTokens = (count: number): string => {
  if (count <= 0) return "0";
  if (count >= 1_000_000_000) {
    const val = count / 1_000_000_000;
    return `${Number.isInteger(val) ? val : val.toFixed(2).replace(/0$/, "")}B`;
  }
  if (count >= 1_000_000) {
    const val = count / 1_000_000;
    return `${Number.isInteger(val) ? val : val.toFixed(1).replace(/\.0$/, "")}M`;
  }
  if (count >= 1_000) {
    const val = count / 1_000;
    return `${Number.isInteger(val) ? val : val.toFixed(1).replace(/\.0$/, "")}k`;
  }
  return String(Math.round(count));
};

export const formatUsd = (amount: number): string => {
  if (!Number.isFinite(amount) || amount <= 0) return "$0.00";
  if (amount < 0.01) return "<$0.01";
  return `$${amount.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
};

export const formatShare = (share: number): string => {
  if (!Number.isFinite(share) || share <= 0) return "0%";
  const pct = share * 100;
  if (pct < 0.1) return "<0.1%";
  return `${pct.toFixed(1)}%`;
};

export const formatSessions = (count: number): string =>
  `${count.toLocaleString()} ${count === 1 ? "session" : "sessions"}`;
