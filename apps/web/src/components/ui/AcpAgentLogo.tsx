import { Zap as ZapIcon } from "@mynaui/icons-react";
import type { ProviderKind } from "@scuttle/contracts";
import { useEffect, useId, useState } from "react";
import {
  siCline,
  siCursor,
  siGooglegemini,
  siJetbrains,
  siKimi,
  siLangchain,
  siMetaai,
  siMinimax,
  siMistralai,
  siQwen,
  siSnowflake,
  siTencenthy,
} from "simple-icons";
import { cn } from "@/lib/utils";
import { type Brand, BrandLogo } from "./BrandLogo.tsx";
import { Icon } from "./Icon.tsx";

const BUILTIN_BRAND_BY_ACP_ID: Readonly<Record<string, Exclude<Brand, "acp-registry">>> = {
  "antigravity-acp": "antigravity",
  "claude-acp": "claude",
  "codex-acp": "codex",
  "github-copilot-cli": "copilot",
  opencode: "opencode",
  "opencode-v2": "opencode",
};

interface SimpleIconBrand {
  readonly title: string;
  readonly path: string;
  readonly fill: string;
}

const SIMPLE_ICON_BY_ACP_ID: Readonly<Record<string, SimpleIconBrand>> = {
  cline: { title: siCline.title, path: siCline.path, fill: "var(--color-fg)" },
  "codebuddy-code": {
    title: "Codebuddy",
    path: siTencenthy.path,
    fill: `#${siTencenthy.hex}`,
  },
  "cortex-code": {
    title: "Cortex Code",
    path: siSnowflake.path,
    fill: `#${siSnowflake.hex}`,
  },
  cursor: { title: siCursor.title, path: siCursor.path, fill: "var(--color-fg)" },
  deepagents: {
    title: "DeepAgents",
    path: siLangchain.path,
    fill: `#${siLangchain.hex}`,
  },
  junie: { title: "Junie", path: siJetbrains.path, fill: "#47E054" },
  kimi: { title: siKimi.title, path: siKimi.path, fill: "var(--color-fg)" },
  "kimi-code": { title: "Kimi Code", path: siKimi.path, fill: "var(--color-fg)" },
  "minimax-code": {
    title: "MiniMax",
    path: siMinimax.path,
    fill: `#${siMinimax.hex}`,
  },
  "mistral-vibe": {
    title: "Mistral Vibe",
    path: siMistralai.path,
    fill: `#${siMistralai.hex}`,
  },
  "muse-code": {
    title: "Muse Code",
    path: siMetaai.path,
    fill: `#${siMetaai.hex}`,
  },
  "qwen-code": {
    title: "Qwen Code",
    path: siQwen.path,
    fill: `#${siQwen.hex}`,
  },
};

const MASK_TINT_BY_ACP_ID: Readonly<Record<string, string>> = {
  "agoragentic-acp": "#60A5FA",
  "amp-acp": "#F34E3F",
  auggie: "#7C6CF6",
  autohand: "#F59E0B",
  bob: "#0F62FE",
  "corust-agent": "#F97316",
  devin: "#2DD4BF",
  "factory-droid": "#FF6B35",
  "fast-agent": "#38BDF8",
  "glm-acp-agent": "#6366F1",
  goose: "#10B981",
  "grok-build": "var(--color-fg)",
  kilo: "#F59E0B",
  kiro: "#9046FF",
  nova: "#A855F7",
  poolside: "#3B82F6",
  qoder: "#38BDF8",
  stakpak: "#22C55E",
};

type IconProbeState = "pending" | "ok" | "error";
const iconProbeCache = new Map<string, IconProbeState>();
const iconProbeListeners = new Map<string, Set<(state: "ok" | "error") => void>>();

const probeRemoteIcon = (url: string, onDone: (state: "ok" | "error") => void): (() => void) => {
  let listeners = iconProbeListeners.get(url);
  if (listeners === undefined) {
    listeners = new Set();
    iconProbeListeners.set(url, listeners);
    const img = new Image();
    const finish = (state: "ok" | "error") => {
      img.onload = null;
      img.onerror = null;
      iconProbeCache.set(url, state);
      const waiting = iconProbeListeners.get(url);
      iconProbeListeners.delete(url);
      if (waiting !== undefined) {
        for (const fn of waiting) fn(state);
      }
    };
    img.onload = () => finish("ok");
    img.onerror = () => finish("error");
    img.src = url;
  }
  listeners.add(onDone);
  return () => {
    listeners.delete(onDone);
  };
};

function useRemoteIconState(url: string | null): IconProbeState {
  const [status, setStatus] = useState<IconProbeState>(() =>
    url === null ? "error" : (iconProbeCache.get(url) ?? "pending"),
  );

  useEffect(() => {
    if (url === null) {
      setStatus("error");
      return;
    }
    const cached = iconProbeCache.get(url);
    if (cached === "ok" || cached === "error") {
      setStatus(cached);
      return;
    }
    setStatus("pending");
    return probeRemoteIcon(url, setStatus);
  }, [url]);

  return status;
}

function GeminiBrandMark({ className }: { readonly className?: string | undefined }) {
  const rawId = useId().replace(/[^\w-]/g, "");
  const gradId = `gemini-brand-${rawId}`;
  return (
    <svg
      role="img"
      aria-label="Gemini CLI"
      viewBox="0 0 24 24"
      className={cn("shrink-0", className)}
    >
      <defs>
        <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#4285F4" />
          <stop offset="52%" stopColor="#9B72CB" />
          <stop offset="100%" stopColor="#D96570" />
        </linearGradient>
      </defs>
      <path d={siGooglegemini.path} fill={`url(#${gradId})`} />
    </svg>
  );
}

export function AcpAgentLogo({
  agentId,
  name,
  hasRemoteIcon = true,
  className,
}: {
  readonly agentId?: string | undefined;
  readonly name: string;
  readonly hasRemoteIcon?: boolean;
  readonly className?: string | undefined;
}) {
  const id = agentId?.trim();
  const proxyUrl = id && hasRemoteIcon ? `/api/acp-registry/icons/${encodeURIComponent(id)}` : null;

  const builtInBrand = id ? BUILTIN_BRAND_BY_ACP_ID[id] : undefined;
  const simpleIcon = id ? SIMPLE_ICON_BY_ACP_ID[id] : undefined;
  const isGemini = id === "gemini";
  const needsProxy = !builtInBrand && !simpleIcon && !isGemini;
  const proxyState = useRemoteIconState(needsProxy ? proxyUrl : null);

  if (builtInBrand !== undefined) {
    return <BrandLogo brand={builtInBrand} className={className} />;
  }

  if (isGemini) {
    return <GeminiBrandMark className={className} />;
  }

  if (simpleIcon !== undefined) {
    return (
      <svg
        role="img"
        aria-label={name || simpleIcon.title}
        viewBox="0 0 24 24"
        fill={simpleIcon.fill}
        className={cn("shrink-0", className)}
      >
        <path d={simpleIcon.path} />
      </svg>
    );
  }

  if (proxyUrl !== null && proxyState === "ok") {
    const tint = (id ? MASK_TINT_BY_ACP_ID[id] : undefined) ?? "var(--color-fg)";
    const maskExpr = `url("${proxyUrl}")`;
    return (
      <span
        role="img"
        aria-label={name}
        className={cn("inline-block shrink-0", className)}
        style={{
          backgroundColor: tint,
          maskImage: maskExpr,
          WebkitMaskImage: maskExpr,
          maskRepeat: "no-repeat",
          WebkitMaskRepeat: "no-repeat",
          maskPosition: "center",
          WebkitMaskPosition: "center",
          maskSize: "contain",
          WebkitMaskSize: "contain",
        }}
      />
    );
  }

  if (proxyUrl !== null && proxyState === "pending") {
    return <span aria-hidden className={cn("inline-block shrink-0", className)} />;
  }

  return (
    <Icon icon={ZapIcon} label={name} className={cn("shrink-0 text-fg-secondary", className)} />
  );
}

export function ProviderMarkLogo({
  kind,
  acpAgentId,
  name,
  className,
}: {
  readonly kind: ProviderKind;
  readonly acpAgentId?: string | undefined;
  readonly name?: string;
  readonly className?: string | undefined;
}) {
  if (kind === "acp-registry") {
    return <AcpAgentLogo agentId={acpAgentId} name={name ?? "ACP agent"} className={className} />;
  }
  return <BrandLogo brand={kind} className={className} />;
}
