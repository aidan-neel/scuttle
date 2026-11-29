export type Provider = "claude" | "codex" | "antigravity";

export type SeedStatus =
  | { readonly kind: "running" }
  | { readonly kind: "needs-input" }
  | { readonly kind: "idle"; readonly age: string };

export interface SeedThread {
  readonly id: string;
  readonly title: string;
  readonly project: string;
  readonly provider: Provider;
  readonly local: boolean;
  readonly status: SeedStatus;
}

export const PROJECT = "scuttle";
export const BRANCH = "feat/sync-rate-limit";
export const MODEL = { effort: "High", name: "Claude Opus 5.5" } as const;
export const NEW_THREAD_TITLE = "Rate limit the sync routes";

export const SEED_THREADS: readonly SeedThread[] = [
  {
    id: "viz",
    local: true,
    project: PROJECT,
    provider: "antigravity",
    status: { kind: "running" },
    title: "Try out the new Scuttle Viz",
  },
  {
    id: "flaky",
    local: false,
    project: PROJECT,
    provider: "codex",
    status: { kind: "needs-input" },
    title: "Fix the flaky checkpoint restore test",
  },
  {
    id: "titlebar",
    local: true,
    project: "scuttle-site",
    provider: "claude",
    status: { age: "4m", kind: "idle" },
    title: "Polish the desktop title bar",
  },
  {
    id: "avatars",
    local: false,
    project: PROJECT,
    provider: "codex",
    status: { age: "1h", kind: "idle" },
    title: "Cache DiceBear avatars locally",
  },
];

export interface ToolStep {
  readonly verb: string;
  readonly live: string;
  readonly target: string;
  readonly detail?: string;
}

export const TOOL_STEPS: readonly ToolStep[] = [
  { live: "Reading", target: "src/httpRoutes.ts", verb: "Read" },
  { detail: "+48", live: "Editing", target: "src/services/syncRateLimit.ts", verb: "Edited" },
  { detail: "12 passed", live: "Running", target: "bun test apps/server", verb: "Ran" },
];

export interface Check {
  readonly name: string;
  readonly time: string;
}

export const PR = { branch: BRANCH, number: 212, title: NEW_THREAD_TITLE } as const;

export const CHECKS: readonly Check[] = [
  { name: "typecheck", time: "21s" },
  { name: "lint", time: "9s" },
  { name: "bun test", time: "38s" },
];

export const DIFF_FILE = { added: 48, path: "apps/server/src/services/syncRateLimit.ts" } as const;

export const DIFF_LINES: readonly string[] = [
  'export class SyncRateLimit extends Context.Service<SyncRateLimit>()("SyncRateLimit", {',
  "  make: Effect.gen(function* () {",
  "    const buckets = yield* Ref.make(HashMap.empty<ClientId, Bucket>())",
  '    const take = Effect.fn("SyncRateLimit.take")(function* (client: ClientId) {',
  "      const bucket = yield* refill(buckets, client)",
  "      if (bucket.tokens < 1) return yield* new RateLimited({ retryAfter: bucket.wait })",
];

export type TokenKind = "keyword" | "string" | "type" | "call" | "number" | "plain";

export interface Token {
  readonly kind: TokenKind;
  readonly text: string;
}

const KEYWORDS = new Set([
  "export",
  "class",
  "extends",
  "const",
  "function",
  "yield",
  "return",
  "if",
  "new",
]);

const TOKEN = /("[^"]*"|\b[A-Za-z_][\w]*\b|\d+|\s+|.)/g;

export const tokenize = (line: string): readonly Token[] => {
  const parts = line.match(TOKEN) ?? [];
  return parts.map((text, index) => {
    const next = parts[index + 1];
    if (text.startsWith('"')) return { kind: "string", text };
    if (/^\d+$/.test(text)) return { kind: "number", text };
    if (KEYWORDS.has(text)) return { kind: "keyword", text };
    if (/^[A-Z]/.test(text)) return { kind: "type", text };
    if (/^[a-z_]\w*$/i.test(text) && next === "(") return { kind: "call", text };
    return { kind: "plain", text };
  });
};
