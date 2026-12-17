import type { Database } from "bun:sqlite";
import type { Thread, SelfDevSettings } from "@scuttle/contracts";
import { readSelfDevSettings } from "../selfDev/selfDevStore.ts";

type Checkout = Pick<Thread, "projectId" | "environment" | "remoteThreadId">;

export const matchesSelfDevProject = (settings: SelfDevSettings, thread: Checkout) =>
  settings.enabled &&
  settings.projectId !== null &&
  thread.projectId === settings.projectId &&
  !thread.environment &&
  !thread.remoteThreadId;

export const formatSelfDevTurnInstruction = (db: Database, thread: Checkout) => {
  const settings = readSelfDevSettings(db);
  if (!settings.autoApplyAgentChanges || !matchesSelfDevProject(settings, thread)) return null;

  return [
    "<scuttle_self_development>",
    "Live self-development is enabled for this Scuttle checkout. Keep the normal feature branch, worktree, commit, push and PR workflow, including scuttle_pr_create and scuttle_pr_watch.",
    "After editing the UI (apps/web), server (apps/server) or shared packages (packages/*), call scuttle_self_dev_apply to update the running app. If deferred, find it with scuttle_tool_search and run it with scuttle_tool_call.",
    "Fix build or server preflight errors and apply again. If serverRestartQueued is true, wrap up the turn cleanly so the desktop shell can restart the verified backend. If nativeRebuildRequired is true, tell the user that Rust/Tauri changes need bun run desktop:install.",
    "</scuttle_self_development>",
  ].join("\n");
};
