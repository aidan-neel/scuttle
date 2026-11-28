import {
  DEFAULT_IDENTICON_STYLE,
  IDENTICON_GRID,
  IDENTICON_STYLE_IDS,
  IDENTICON_STYLE_LABELS,
  type IdenticonStyle,
  identicon,
  localIdenticonPath,
} from "@scuttle/shared/identicon";
import { memo, useEffect, useState, useSyncExternalStore } from "react";
import type { PickerOption } from "@/components/ui/Picker.tsx";
import { getDesktopBridge } from "@/lib/desktopBridge.ts";
import { cn } from "@/lib/utils";

const SIZES = {
  sm: { box: 16, radius: 4, classes: "size-4 rounded-[0.25rem]" },
  md: { box: 24, radius: 6, classes: "size-6 rounded-chip" },
  lg: { box: 32, radius: 8, classes: "size-8 rounded-row" },
  xl: { box: 56, radius: 14, classes: "size-14 rounded-dialog" },
} as const;

type IdenticonSize = keyof typeof SIZES;

const MAX_CONSECUTIVE_FAILURES = 3;
const CIRCUIT_BREAKER_COOLDOWN_MS = 30_000;
const FALLBACK_CACHE_MAX = 512;

const failedUrls = new Map<string, number>();
const listeners = new Set<() => void>();
const fallbackPathCache = new Map<
  string,
  { readonly background: string; readonly foreground: string; readonly path: string }
>();
let consecutiveFailures = 0;
let disabledUntil = 0;
let cooldownTimer: ReturnType<typeof setTimeout> | null = null;
let failureVersion = 0;
let cachedDesktopBaseUrl: string | undefined;
let pendingDesktopBaseUrl: Promise<string | undefined> | null = null;

function notifyListeners(): void {
  failureVersion += 1;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const getFailureVersion = () => failureVersion;
const getServerFailureVersion = () => 0;

function scheduleRecoveryTimer(now: number): void {
  if (cooldownTimer !== null) {
    clearTimeout(cooldownTimer);
    cooldownTimer = null;
  }
  let nextWake = disabledUntil > now ? disabledUntil : Number.POSITIVE_INFINITY;
  for (const failedAt of failedUrls.values()) {
    const expiresAt = failedAt + CIRCUIT_BREAKER_COOLDOWN_MS;
    if (expiresAt < nextWake) nextWake = expiresAt;
  }
  if (!Number.isFinite(nextWake)) return;
  cooldownTimer = setTimeout(
    () => {
      cooldownTimer = null;
      const tickNow = Date.now();
      let changed = false;
      if (disabledUntil > 0 && tickNow >= disabledUntil) {
        disabledUntil = 0;
        consecutiveFailures = 0;
        changed = true;
      }
      for (const [url, failedAt] of failedUrls) {
        if (tickNow - failedAt >= CIRCUIT_BREAKER_COOLDOWN_MS) {
          failedUrls.delete(url);
          changed = true;
        }
      }
      scheduleRecoveryTimer(tickNow);
      if (changed) notifyListeners();
    },
    Math.max(1, nextWake - now),
  );
}

function recordLoadSuccess(url: string): void {
  const removed = failedUrls.delete(url);
  const wasDisabled = disabledUntil > 0;
  consecutiveFailures = 0;
  disabledUntil = 0;
  scheduleRecoveryTimer(Date.now());
  if (removed || wasDisabled) notifyListeners();
}

function recordLoadFailure(url: string): void {
  const now = Date.now();
  const prev = failedUrls.get(url);
  if (prev !== undefined && now - prev < CIRCUIT_BREAKER_COOLDOWN_MS) return;
  failedUrls.set(url, now);
  consecutiveFailures += 1;
  if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
    disabledUntil = now + CIRCUIT_BREAKER_COOLDOWN_MS;
  }
  scheduleRecoveryTimer(now);
  notifyListeners();
}

function getSyncIdenticonBaseUrl(): string | undefined {
  if (cachedDesktopBaseUrl !== undefined) return cachedDesktopBaseUrl;
  const bridge = typeof window !== "undefined" ? getDesktopBridge() : null;
  if (bridge === null) return "";
  if (bridge.info !== undefined) {
    cachedDesktopBaseUrl = bridge.info.serverUrl.replace(/\/+$/, "");
    return cachedDesktopBaseUrl;
  }
  return undefined;
}

function resolveIdenticonBaseUrl(): Promise<string | undefined> {
  const sync = getSyncIdenticonBaseUrl();
  if (sync !== undefined) return Promise.resolve(sync);
  if (pendingDesktopBaseUrl !== null) return pendingDesktopBaseUrl;
  const bridge = typeof window !== "undefined" ? getDesktopBridge() : null;
  if (bridge === null) return Promise.resolve("");
  pendingDesktopBaseUrl = bridge
    .getDesktopInfo()
    .then((info) => {
      cachedDesktopBaseUrl = info.serverUrl.replace(/\/+$/, "");
      return cachedDesktopBaseUrl;
    })
    .catch(() => undefined);
  return pendingDesktopBaseUrl;
}

const fmt = (value: number): string => String(Math.round(value * 100) / 100);

function getFallbackSpec(name: string, size: IdenticonSize) {
  const key = `${name}\0${size}`;
  const cached = fallbackPathCache.get(key);
  if (cached !== undefined) return cached;
  const { box } = SIZES[size];
  const { foreground, background, cells } = identicon(name);
  const pad = box * 0.18;
  const cell = (box - pad * 2) / IDENTICON_GRID;
  let path = "";
  for (let y = 0; y < cells.length; y += 1) {
    const row = cells[y];
    if (row === undefined) continue;
    for (let x = 0; x < row.length; x += 1) {
      if (row[x]) {
        path += `M${fmt(pad + x * cell)} ${fmt(pad + y * cell)}h${fmt(cell)}v${fmt(cell)}h${fmt(-cell)}z`;
      }
    }
  }
  const spec = { background, foreground, path };
  if (fallbackPathCache.size >= FALLBACK_CACHE_MAX) {
    const oldest = fallbackPathCache.keys().next().value;
    if (oldest !== undefined) fallbackPathCache.delete(oldest);
  }
  fallbackPathCache.set(key, spec);
  return spec;
}

interface IdenticonProps {
  name: string;
  size: IdenticonSize;
  style?: IdenticonStyle | undefined;
  className?: string;
}

function FallbackIdenticon({ name, size, className }: IdenticonProps) {
  const { box, radius, classes } = SIZES[size];
  const spec = getFallbackSpec(name, size);

  return (
    <svg
      aria-hidden
      width={box}
      height={box}
      viewBox={`0 0 ${box} ${box}`}
      className={cn("shrink-0 select-none", classes, className)}
    >
      <rect width={box} height={box} rx={radius} fill={spec.background} />
      <path d={spec.path} fill={spec.foreground} />
    </svg>
  );
}

export const Identicon = memo(function Identicon({
  name,
  size,
  style = DEFAULT_IDENTICON_STYLE,
  className,
}: IdenticonProps) {
  const { box, classes } = SIZES[size];
  const [baseUrl, setBaseUrl] = useState<string | undefined>(getSyncIdenticonBaseUrl);
  useSyncExternalStore(subscribe, getFailureVersion, getServerFailureVersion);

  useEffect(() => {
    if (baseUrl !== undefined) return;
    let active = true;
    void resolveIdenticonBaseUrl().then((resolved) => {
      if (active && resolved !== undefined) setBaseUrl(resolved);
    });
    return () => {
      active = false;
    };
  }, [baseUrl]);

  if (baseUrl === undefined) {
    return (
      <FallbackIdenticon
        name={name}
        size={size}
        {...(className !== undefined ? { className } : {})}
      />
    );
  }

  const url = `${baseUrl}${localIdenticonPath(name, style)}`;
  if (disabledUntil > 0 || failedUrls.has(url)) {
    return (
      <FallbackIdenticon
        name={name}
        size={size}
        {...(className !== undefined ? { className } : {})}
      />
    );
  }

  return (
    <img
      src={url}
      alt=""
      aria-hidden
      width={box}
      height={box}
      loading="lazy"
      decoding="async"
      onLoad={() => recordLoadSuccess(url)}
      onError={() => recordLoadFailure(url)}
      className={cn("shrink-0 bg-fg/[0.06] object-cover select-none", classes, className)}
    />
  );
});

export function identiconStyleOptions(seed: string): ReadonlyArray<PickerOption<IdenticonStyle>> {
  return IDENTICON_STYLE_IDS.map((styleId) => ({
    value: styleId,
    label: IDENTICON_STYLE_LABELS[styleId],
    icon: <Identicon name={seed} style={styleId} size="sm" className="size-3.5" />,
  }));
}
