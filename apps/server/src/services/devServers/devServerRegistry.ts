import type { DevServerSnapshot } from "@scuttle/contracts";

export const normalizeCommand = (command: string): string => command.trim().replace(/\s+/g, " ");

export const normalizeName = (name: string): string =>
  name.trim().replace(/\s+/g, " ").toLowerCase();

const RUNNER_WORDS = new Set([
  "npm",
  "pnpm",
  "yarn",
  "bun",
  "bunx",
  "npx",
  "run",
  "exec",
  "x",
  "node",
  "deno",
  "python",
  "python3",
  "uv",
  "cargo",
  "go",
  "task",
  "sh",
  "bash",
]);

const slug = (token: string): string => {
  const base = token.split(/[\\/]/).pop() ?? token;
  return base
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[^a-z0-9]+/, "")
    .replace(/-+$/, "")
    .slice(0, 64);
};

export const deriveName = (command: string): string => {
  const tokens = normalizeCommand(command)
    .split(" ")
    .filter((token) => token.length > 0 && !/^[A-Za-z_][A-Za-z0-9_]*=/.test(token));
  const meaningful = tokens.filter((token) => !token.startsWith("-") && !RUNNER_WORDS.has(token));
  const picked = slug(meaningful[0] ?? tokens[0] ?? "");

  return picked.length > 0 ? picked : "server";
};

export interface DedupeSpec {
  readonly cwd: string;
  readonly port: number | null;
  readonly name: string;
  readonly command: string;
}

export interface DedupeCandidate extends DedupeSpec {
  readonly id: string;
}

export const matchesSpec = (candidate: DedupeSpec, wanted: DedupeSpec): boolean => {
  if (candidate.cwd !== wanted.cwd) return false;
  if (wanted.port !== null && candidate.port === wanted.port) return true;
  if (wanted.port !== null && candidate.port !== null) return false;

  return (
    normalizeName(candidate.name) === normalizeName(wanted.name) ||
    normalizeCommand(candidate.command) === normalizeCommand(wanted.command)
  );
};

export const findReusable = <T extends DedupeCandidate>(
  healthy: ReadonlyArray<T>,
  wanted: DedupeSpec,
): T | null => healthy.find((candidate) => matchesSpec(candidate, wanted)) ?? null;

export const findPortOwner = <T extends { readonly port: number | null }>(
  healthy: ReadonlyArray<T>,
  port: number,
): T | null => healthy.find((candidate) => candidate.port === port) ?? null;

export const isHealthy = (server: Pick<DevServerSnapshot, "status">): boolean =>
  server.status === "starting" || server.status === "running";
