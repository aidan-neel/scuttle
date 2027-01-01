import { SkillsHubBundle } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { SkillsHubError } from "./skillsHubError.ts";

const decodeBundle = Schema.decodeUnknownEffect(SkillsHubBundle);

export const resolveBundleUrl = (rawUrl: string): string | null => {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  const pathname = parsed.pathname.replace(/\/+$/, "");
  if (pathname.endsWith("/api/skills-hub/bundle")) return parsed.toString();
  parsed.pathname = `${pathname}/api/skills-hub/bundle`;
  return parsed.toString();
};

const syncFailed = (detail: string) => new SkillsHubError({ reason: "sync-failed", detail });

/** Downloads and checks the bundle another Scuttle serves as the central skills hub. */
export const fetchSkillsBundle = Effect.fn("remoteSkillsHub.fetchSkillsBundle")(function* (
  fetcher: typeof fetch,
  hubUrl: string,
) {
  const bundleUrl = resolveBundleUrl(hubUrl);
  if (bundleUrl === null) {
    return yield* new SkillsHubError({
      reason: "invalid",
      detail: "Configure a valid Central Skills Hub URL before syncing.",
    });
  }

  const response = yield* Effect.tryPromise({
    try: () => fetcher(bundleUrl, { headers: { accept: "application/json" } }),
    catch: (cause) =>
      syncFailed(
        `Could not reach ${bundleUrl}: ${cause instanceof Error ? cause.message : String(cause)}`,
      ),
  });
  if (!response.ok) {
    return yield* syncFailed(`Central Skills Hub returned HTTP ${response.status}.`);
  }

  const rawJson = yield* Effect.tryPromise({
    try: () => response.json(),
    catch: () => syncFailed("Central Skills Hub returned invalid JSON."),
  });
  return yield* decodeBundle(rawJson).pipe(
    Effect.mapError(() =>
      syncFailed("Central Skills Hub payload did not match the bundle schema."),
    ),
  );
});
