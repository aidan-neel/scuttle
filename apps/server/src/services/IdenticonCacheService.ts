import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import {
  dicebearIdenticonUrl,
  identiconFallbackSvg,
  type IdenticonStyle,
} from "@scuttle/shared/identicon";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ServerConfig from "../config.ts";

const MAX_MEMORY_ENTRIES = 512;
const MAX_SVG_BYTES = 128 * 1024;
const DEFAULT_FETCH_TIMEOUT_MS = 3_000;
const MAX_CONSECUTIVE_FAILURES = 3;
const CIRCUIT_BREAKER_COOLDOWN_MS = 30_000;

interface IdenticonSvgResult {
  readonly svg: string;
  readonly cached: boolean;
}

interface IdenticonCacheOptions {
  readonly fetchFn?: (input: string, init?: RequestInit) => Promise<Response>;
  readonly timeoutMs?: number;
}

export class IdenticonCacheService extends Context.Service<
  IdenticonCacheService,
  {
    readonly getSvg: (style: IdenticonStyle, seed: string) => Effect.Effect<IdenticonSvgResult>;
  }
>()("scuttle/server/IdenticonCacheService") {}

const hashKey = (style: IdenticonStyle, seed: string): string =>
  new Bun.CryptoHasher("sha256").update(`${style}\0${seed}`).digest("hex");

const isSafeSvg = (raw: string): boolean => {
  if (raw.length === 0 || Buffer.byteLength(raw, "utf8") > MAX_SVG_BYTES) return false;
  const trimmed = raw.trimStart();
  if (!trimmed.startsWith("<svg") && !trimmed.startsWith("<?xml")) return false;
  if (/<script\b/i.test(trimmed)) return false;
  return true;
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

const make = (options: IdenticonCacheOptions = {}) =>
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const cacheRoot = NodePath.join(config.dataDir, "cache", "identicons");
    const fetchFn = options.fetchFn ?? ((input, init) => fetch(input, init));
    const timeoutMs = options.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS;

    const memory = new Map<string, string>();
    const inFlight = new Map<string, Promise<IdenticonSvgResult>>();
    let consecutiveFailures = 0;
    let disabledUntil = 0;

    const setMemory = (key: string, svg: string): void => {
      if (memory.has(key)) memory.delete(key);
      else if (memory.size >= MAX_MEMORY_ENTRIES) {
        const oldest = memory.keys().next().value;
        if (oldest !== undefined) memory.delete(oldest);
      }
      memory.set(key, svg);
    };

    const diskPathFor = (style: IdenticonStyle, digest: string): string =>
      NodePath.join(cacheRoot, style, `${digest}.svg`);

    const fetchUpstream = async (
      style: IdenticonStyle,
      seed: string,
      key: string,
      diskPath: string,
    ): Promise<IdenticonSvgResult> => {
      const now = Date.now();
      if (disabledUntil > now) {
        return { svg: identiconFallbackSvg(seed), cached: false };
      }
      try {
        const response = await fetchFn(dicebearIdenticonUrl(seed, style), {
          signal: AbortSignal.timeout(timeoutMs),
          headers: { Accept: "image/svg+xml" },
        });
        const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
        if (!response.ok || (contentType.length > 0 && !contentType.includes("svg"))) {
          throw new Error(`Unexpected DiceBear response (${response.status})`);
        }
        const svg = await response.text();
        if (!isSafeSvg(svg)) {
          throw new Error("Invalid SVG payload from DiceBear");
        }
        consecutiveFailures = 0;
        disabledUntil = 0;
        setMemory(key, svg);
        writeAtomic(diskPath, svg);
        return { svg, cached: true };
      } catch {
        consecutiveFailures += 1;
        if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
          disabledUntil = Date.now() + CIRCUIT_BREAKER_COOLDOWN_MS;
        }
        return { svg: identiconFallbackSvg(seed), cached: false };
      }
    };

    const resolveSvg = async (style: IdenticonStyle, seed: string): Promise<IdenticonSvgResult> => {
      const digest = hashKey(style, seed);
      const key = `${style}/${digest}`;
      const memHit = memory.get(key);
      if (memHit !== undefined) {
        setMemory(key, memHit);
        return { svg: memHit, cached: true };
      }

      const diskPath = diskPathFor(style, digest);
      try {
        const diskSvg = NodeFS.readFileSync(diskPath, "utf8");
        if (isSafeSvg(diskSvg)) {
          setMemory(key, diskSvg);
          return { svg: diskSvg, cached: true };
        }
      } catch {
        // Disk cache miss; fetch upstream below.
      }

      const pending = inFlight.get(key);
      if (pending !== undefined) return pending;

      const promise = fetchUpstream(style, seed, key, diskPath).finally(() => {
        if (inFlight.get(key) === promise) inFlight.delete(key);
      });
      inFlight.set(key, promise);
      return promise;
    };

    const getSvg = Effect.fn("IdenticonCacheService.getSvg")(
      (style: IdenticonStyle, seed: string) => Effect.promise(() => resolveSvg(style, seed)),
    );

    return IdenticonCacheService.of({ getSvg });
  });

export const makeLayer = (options?: IdenticonCacheOptions) =>
  Layer.effect(IdenticonCacheService, make(options));
export const layer = makeLayer();
