import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { fetchRegistry } from "./acpRegistry.ts";

const AGENT_ID_RE = /^[a-z0-9][a-z0-9._-]*$/u;
const MAX_ICON_BYTES = 128 * 1024;
const MAX_MEMORY_ENTRIES = 256;
const ICON_FETCH_TIMEOUT_MS = 5_000;

const iconMemory = new Map<string, string>();
const iconInFlight = new Map<string, Promise<string | null>>();

export const clearAcpIconCache = (): void => {
  iconMemory.clear();
  iconInFlight.clear();
};

export const isSafeIconSvg = (raw: string): boolean => {
  if (raw.length === 0 || Buffer.byteLength(raw, "utf8") > MAX_ICON_BYTES) return false;
  const trimmed = raw.trimStart();
  if (!trimmed.startsWith("<svg") && !trimmed.startsWith("<?xml")) return false;
  if (/<script\b/i.test(trimmed)) return false;
  if (/\son[a-z]+\s*=/i.test(trimmed)) return false;
  if (/javascript:/i.test(trimmed)) return false;
  return true;
};

const rememberIcon = (key: string, svg: string): void => {
  if (iconMemory.has(key)) iconMemory.delete(key);
  else if (iconMemory.size >= MAX_MEMORY_ENTRIES) {
    const oldest = iconMemory.keys().next().value;
    if (oldest !== undefined) iconMemory.delete(oldest);
  }
  iconMemory.set(key, svg);
};

const writeAtomic = (targetPath: string, content: string): void => {
  NodeFS.mkdirSync(NodePath.dirname(targetPath), { recursive: true });
  const tempPath = `${targetPath}.tmp.${process.pid}.${Math.random().toString(36).slice(2, 10)}`;
  try {
    NodeFS.writeFileSync(tempPath, content, "utf8");
    NodeFS.renameSync(tempPath, targetPath);
  } catch {
    try {
      NodeFS.rmSync(tempPath, { force: true });
    } catch {
      // Ignore cleanup failures.
    }
  }
};

export const fetchAcpRegistryIconSvg = async (opts: {
  readonly agentId: string;
  readonly dataDir: string;
  readonly registryUrl?: string;
  readonly fetchFn?: typeof fetch;
}): Promise<string | null> => {
  const { agentId, dataDir, registryUrl, fetchFn = fetch } = opts;
  if (!AGENT_ID_RE.test(agentId)) return null;

  const resolvedDataDir = NodePath.resolve(dataDir);
  const memKey = `${resolvedDataDir}\0${agentId}`;
  const memHit = iconMemory.get(memKey);
  if (memHit !== undefined) {
    rememberIcon(memKey, memHit);
    return memHit;
  }

  const diskPath = NodePath.join(
    resolvedDataDir,
    "cache",
    "acp-registry",
    "icons",
    `${agentId}.svg`,
  );
  try {
    const diskSvg = NodeFS.readFileSync(diskPath, "utf8");
    if (isSafeIconSvg(diskSvg)) {
      rememberIcon(memKey, diskSvg);
      return diskSvg;
    }
  } catch {
    // Disk cache miss.
  }

  const pending = iconInFlight.get(memKey);
  if (pending !== undefined) return pending;

  const promise = (async (): Promise<string | null> => {
    try {
      const index = await fetchRegistry({
        dataDir: resolvedDataDir,
        ...(registryUrl ? { registryUrl } : {}),
        fetchFn,
      });
      const agent = index.agents.find((entry) => entry.id === agentId);
      if (!agent?.icon) return null;
      const response = await fetchFn(agent.icon, {
        signal: AbortSignal.timeout(ICON_FETCH_TIMEOUT_MS),
        headers: { Accept: "image/svg+xml" },
      });
      if (!response.ok) return null;
      const svg = await response.text();
      if (!isSafeIconSvg(svg)) return null;
      rememberIcon(memKey, svg);
      writeAtomic(diskPath, svg);
      return svg;
    } catch {
      return null;
    }
  })().finally(() => {
    if (iconInFlight.get(memKey) === promise) iconInFlight.delete(memKey);
  });

  iconInFlight.set(memKey, promise);
  return promise;
};
