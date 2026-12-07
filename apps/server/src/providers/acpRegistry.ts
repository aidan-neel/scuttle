import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import * as Schema from "effect/Schema";

const ACP_REGISTRY_URL = "https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json";
const MAX_REGISTRY_BYTES = 1024 * 1024;
const REGISTRY_TIMEOUT_MS = 30_000;
const REGISTRY_CACHE_TTL_MS = 5 * 60 * 1_000;

const SEMVER = "v?[0-9]+\\.[0-9]+\\.[0-9]+(?:-[0-9A-Za-z.-]+)?(?:\\+[0-9A-Za-z.-]+)?";
export const NPX_RE = new RegExp(`^(?:@[^/@\\s]+/[^@\\s]+|[a-z0-9][a-z0-9._-]*)@${SEMVER}$`, "iu");
export const UVX_RE = new RegExp(`^[a-z0-9][a-z0-9._-]*(?:@|==)${SEMVER}$`, "iu");
const BText = Schema.String.check(Schema.isMaxLength(1_024));
const BVer = Schema.String.check(
  Schema.isMaxLength(128),
  Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9._+-]*$/u),
);
const HttpsUrl = Schema.String.check(
  Schema.isMaxLength(2_048),
  Schema.makeFilter((v) => {
    if (!URL.canParse(v)) return "Invalid URL.";
    const u = new URL(v);
    return (u.protocol === "https:" && !u.username && !u.password) || "Must be HTTPS.";
  }),
);
export const pin = (re: RegExp) =>
  Schema.String.check(
    Schema.isMaxLength(256),
    Schema.makeFilter((v) => re.test(v) || "Pin semver."),
  );
const OptArgs = Schema.optionalKey(Schema.Array(BText).check(Schema.isMaxLength(64)));
const OptEnv = Schema.optionalKey(
  Schema.Record(Schema.String.check(Schema.isMaxLength(256)), BText),
);
const distPkg = (re: RegExp) =>
  Schema.optionalKey(Schema.Struct({ package: pin(re), args: OptArgs, env: OptEnv }));

const AcpRegistryBinaryTarget = Schema.Struct({
  archive: HttpsUrl,
  cmd: BText,
  sha256: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/iu))),
  args: OptArgs,
  env: OptEnv,
});
export type AcpRegistryBinaryTarget = typeof AcpRegistryBinaryTarget.Type;

export const AcpRegistryAgent = Schema.Struct({
  id: Schema.String.check(Schema.isMaxLength(128), Schema.isPattern(/^[a-z0-9][a-z0-9._-]*$/u)),
  name: Schema.String.check(Schema.isTrimmed(), Schema.isNonEmpty(), Schema.isMaxLength(160)),
  version: BVer,
  description: BText,
  icon: Schema.optionalKey(HttpsUrl),
  website: Schema.optionalKey(HttpsUrl),
  repository: Schema.optionalKey(HttpsUrl),
  distribution: Schema.Struct({
    binary: Schema.optionalKey(Schema.Record(Schema.String, AcpRegistryBinaryTarget)),
    npx: distPkg(NPX_RE),
    uvx: distPkg(UVX_RE),
  }),
});
export type AcpRegistryAgent = typeof AcpRegistryAgent.Type;
export interface AcpRegistryIndex {
  readonly version: string;
  readonly agents: ReadonlyArray<AcpRegistryAgent>;
  readonly agentsById: ReadonlyMap<string, AcpRegistryAgent>;
}

export class AcpRegistryError extends Schema.TaggedError<AcpRegistryError>()("AcpRegistryError", {
  reason: Schema.Literals([
    "registry_unavailable",
    "agent_not_found",
    "unsupported_platform",
    "unsupported_distribution",
    "download_failed",
    "checksum_mismatch",
    "archive_invalid",
    "runner_unavailable",
    "install_failed",
  ]),
  detail: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return this.detail;
  }
}

type AcpRegistryPlatformTarget = `${"darwin" | "linux" | "windows"}-${"aarch64" | "x86_64"}`;
type AcpRegistryDistributionKind = "binary" | "npx" | "uvx";
export type AcpRegistryDistributionPreference = "auto" | AcpRegistryDistributionKind;
interface ResolvedDistribution {
  readonly kind: AcpRegistryDistributionKind;
  readonly args: ReadonlyArray<string>;
  readonly env: Readonly<Record<string, string>>;
  readonly binaryTarget?: AcpRegistryBinaryTarget;
  readonly platformTarget?: AcpRegistryPlatformTarget;
  readonly packageName?: string;
}
export type ErrReason = AcpRegistryError["reason"];
export type EnvMap = Record<string, string | undefined>;
export type RegistryFetchFn = (url: string, init?: RequestInit) => Promise<Response>;

interface InFlightRegistryFetch {
  readonly generation: number;
  readonly promise: Promise<AcpRegistryIndex>;
}

let clearGeneration = 0;
const keyGenerations = new Map<string, number>();
const cache = new Map<string, { readonly index: AcpRegistryIndex; readonly fetchedAtMs: number }>();
const inFlight = new Map<string, InFlightRegistryFetch>();

export const clearRegistryCache = (): void => {
  clearGeneration += 1;
  cache.clear();
  inFlight.clear();
};

const isCurrentGeneration = (key: string, expectedClear: number, expectedKey: number): boolean =>
  clearGeneration === expectedClear && (keyGenerations.get(key) ?? 0) === expectedKey;
export const mkdirP = (dir: string) => fs.mkdirSync(dir, { recursive: true });
export const rmRf = (target: string) => fs.rmSync(target, { recursive: true, force: true });
export const fail = (reason: ErrReason, detail: string, cause?: unknown): never => {
  throw new AcpRegistryError({ reason, detail, cause });
};
export const assertHttps = (url: string, reason: ErrReason): string => {
  try {
    return Schema.decodeUnknownSync(HttpsUrl)(url);
  } catch (c) {
    return fail(reason, `URL must use HTTPS: ${url}`, c);
  }
};

const Envelope = Schema.Struct({
  version: BVer,
  agents: Schema.Array(Schema.Unknown).check(Schema.isMaxLength(2_000)),
});
const decodeAgent = Schema.decodeUnknownOption(AcpRegistryAgent);

export const parseRegistryJson = (raw: string | unknown): AcpRegistryIndex => {
  try {
    const envelope = Schema.decodeUnknownSync(Envelope)(
      typeof raw === "string" ? JSON.parse(raw) : raw,
    );
    const agents = envelope.agents.flatMap((entry) => {
      const decoded = decodeAgent(entry);
      return decoded._tag === "Some" ? [decoded.value] : [];
    });
    const agentsById = new Map<string, AcpRegistryAgent>();
    for (const agent of agents) {
      if (!agentsById.has(agent.id)) agentsById.set(agent.id, agent);
    }
    return { version: envelope.version, agents, agentsById };
  } catch (cause) {
    return fail("registry_unavailable", "Invalid ACP Registry JSON or schema.", cause);
  }
};

export const readStream = async (
  response: Response,
  maxBytes: number,
  reason: ErrReason,
  onChunk: (chunk: Uint8Array) => void,
): Promise<void> => {
  const declaredLength = Number(response.headers.get("content-length") ?? NaN);
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    fail(reason, `Exceeds ${maxBytes} bytes.`);
  }

  const reader = response.body?.getReader();
  if (!reader) {
    const body = new Uint8Array(await response.arrayBuffer());
    if (body.byteLength > maxBytes) fail(reason, `Exceeds ${maxBytes} bytes.`);
    return onChunk(body);
  }
  try {
    for (let total = 0; ;) {
      const { done, value } = await reader.read();
      if (done) return;
      if ((total += value.byteLength) > maxBytes) {
        await reader.cancel().catch(() => {});
        fail(reason, `Exceeds ${maxBytes} bytes.`);
      }
      onChunk(value);
    }
  } finally {
    reader.releaseLock();
  }
};

const writeRegistryCache = (cachePath: string, text: string) => {
  mkdirP(path.dirname(cachePath));
  const tempPath = `${cachePath}.${process.pid}-${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(tempPath, text, "utf8");
    fs.renameSync(tempPath, cachePath);
  } finally {
    rmRf(tempPath);
  }
};

const readDiskFallback = (
  cachePath: string,
  key: string,
  now: number,
  expectedClear: number,
  expectedKey: number,
): AcpRegistryIndex | null => {
  if (!fs.existsSync(cachePath)) return null;
  try {
    const index = parseRegistryJson(fs.readFileSync(cachePath, "utf8"));
    if (isCurrentGeneration(key, expectedClear, expectedKey)) {
      cache.set(key, { index, fetchedAtMs: now });
    }
    return index;
  } catch {
    return null;
  }
};

export const fetchRegistry = async (options: {
  readonly dataDir: string;
  readonly registryUrl?: string;
  readonly fetchFn?: RegistryFetchFn;
  readonly forceRefresh?: boolean;
  readonly nowMs?: number;
}): Promise<AcpRegistryIndex> => {
  const { dataDir, registryUrl = ACP_REGISTRY_URL, fetchFn = fetch, forceRefresh } = options;
  const url = assertHttps(registryUrl, "registry_unavailable");
  const dir = path.resolve(dataDir);
  const key = `${dir}\0${url}`;
  const now = options.nowMs ?? Date.now();
  const cached = cache.get(key);
  const age = cached ? now - cached.fetchedAtMs : -1;
  if (!forceRefresh && cached && age >= 0 && age < REGISTRY_CACHE_TTL_MS) return cached.index;

  const cachePath = path.join(dir, "cache", "acp-registry", "registry.json");

  if (!forceRefresh) {
    const pending = inFlight.get(key);
    if (pending !== undefined) {
      const startedClear = clearGeneration;
      try {
        return await pending.promise;
      } catch (error) {
        const fallback = readDiskFallback(cachePath, key, now, startedClear, pending.generation);
        if (fallback !== null) return fallback;
        throw error;
      }
    }
  }

  const startedClear = clearGeneration;
  const generation = (keyGenerations.get(key) ?? 0) + 1;
  keyGenerations.set(key, generation);

  const upstream = (async (): Promise<AcpRegistryIndex> => {
    try {
      const response = await fetchFn(url, { signal: AbortSignal.timeout(REGISTRY_TIMEOUT_MS) });
      if (!response.ok) fail("registry_unavailable", `Registry HTTP ${response.status}.`);
      const chunks: Uint8Array[] = [];
      await readStream(response, MAX_REGISTRY_BYTES, "registry_unavailable", (chunk) =>
        chunks.push(chunk),
      );
      const text = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
      const index = parseRegistryJson(text);
      if (isCurrentGeneration(key, startedClear, generation)) {
        writeRegistryCache(cachePath, text);
        cache.set(key, { index, fetchedAtMs: now });
      }
      return index;
    } catch (error) {
      if (error instanceof AcpRegistryError) throw error;
      return fail("registry_unavailable", `Registry fetch failed: ${String(error)}`, error);
    }
  })().finally(() => {
    if (inFlight.get(key)?.generation === generation) inFlight.delete(key);
  });

  inFlight.set(key, { generation, promise: upstream });

  try {
    return await upstream;
  } catch (error) {
    if (!forceRefresh) {
      const fallback = readDiskFallback(cachePath, key, now, startedClear, generation);
      if (fallback !== null) return fallback;
    }
    throw error;
  }
};

export const resolvePlatformTarget = (
  plat: NodeJS.Platform = process.platform,
  arch: NodeJS.Architecture = process.arch,
): AcpRegistryPlatformTarget | undefined => {
  const os = plat === "darwin" ? "darwin" : plat === "linux" ? "linux" : undefined;
  const normOs = os ?? (plat === "win32" ? "windows" : undefined);
  const cpu = arch === "arm64" ? "aarch64" : arch === "x64" ? "x86_64" : undefined;
  return normOs && cpu ? `${normOs}-${cpu}` : undefined;
};

export const resolvePlatformTargetCandidates = (
  plat: NodeJS.Platform = process.platform,
  arch: NodeJS.Architecture = process.arch,
): ReadonlyArray<AcpRegistryPlatformTarget> => {
  const target = resolvePlatformTarget(plat, arch);
  return target === "windows-aarch64"
    ? ["windows-aarch64", "windows-x86_64"]
    : target
      ? [target]
      : [];
};

export const resolveDistribution = (
  agent: AcpRegistryAgent,
  preference: AcpRegistryDistributionPreference = "auto",
  plat: NodeJS.Platform = process.platform,
  arch: NodeJS.Architecture = process.arch,
): ResolvedDistribution | undefined => {
  const target = resolvePlatformTargetCandidates(plat, arch).find(
    (candidate) => agent.distribution.binary?.[candidate],
  );
  const binary = target ? agent.distribution.binary?.[target] : undefined;
  for (const kind of preference === "auto" ? (["binary", "npx", "uvx"] as const) : [preference]) {
    if (kind === "binary" && binary && target)
      return {
        kind,
        args: binary.args ?? [],
        env: binary.env ?? {},
        binaryTarget: binary,
        platformTarget: target,
      };
    const pkg = kind === "binary" ? undefined : agent.distribution[kind];
    if (pkg) return { kind, args: pkg.args ?? [], env: pkg.env ?? {}, packageName: pkg.package };
  }
  return undefined;
};
