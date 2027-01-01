export const DEFAULT_WORKER_MAX_OLD_SPACE_MB = 1024;

const MIN_WORKER_MAX_OLD_SPACE_MB = 256;
const MAX_WORKER_MAX_OLD_SPACE_MB = 16_384;
const MAX_OLD_SPACE_FLAG = /(?:^|\s)--max-old-space-size(?:=|\s|$)/;

const workerMaxOldSpaceMb = (env: Readonly<Record<string, string | undefined>>): number | null => {
  const raw = env.SCUTTLE_WORKER_MAX_OLD_SPACE_MB?.trim();
  if (raw === undefined || raw.length === 0) return DEFAULT_WORKER_MAX_OLD_SPACE_MB;
  const lowered = raw.toLowerCase();
  if (lowered === "0" || lowered === "off") return null;
  if (!/^\d+$/.test(raw)) return DEFAULT_WORKER_MAX_OLD_SPACE_MB;
  const parsed = Number(raw);
  return parsed >= MIN_WORKER_MAX_OLD_SPACE_MB && parsed <= MAX_WORKER_MAX_OLD_SPACE_MB
    ? parsed
    : DEFAULT_WORKER_MAX_OLD_SPACE_MB;
};

export const workerMemoryEnv = (
  baseNodeOptions: string | undefined,
  env: Readonly<Record<string, string | undefined>> = process.env,
): Record<string, string> => {
  if (baseNodeOptions !== undefined && MAX_OLD_SPACE_FLAG.test(baseNodeOptions)) return {};
  const limitMb = workerMaxOldSpaceMb(env);
  if (limitMb === null) return {};
  const flag = `--max-old-space-size=${limitMb}`;
  const existing = baseNodeOptions?.trim();
  return { NODE_OPTIONS: existing && existing.length > 0 ? `${existing} ${flag}` : flag };
};
