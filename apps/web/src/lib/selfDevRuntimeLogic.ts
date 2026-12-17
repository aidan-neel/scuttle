import type { SelfDevStatus } from "@scuttle/contracts";
import { DEV_WEB_BUILD_ID } from "@scuttle/shared/webBuildId";

export const LIVE_LOADED_STORAGE_KEY = "scuttle.selfDev.liveLoaded";
export const RELOADED_GENERATION_STORAGE_KEY = "scuttle.selfDev.reloadedGen";
export const RESTART_ATTEMPTED_STORAGE_KEY = "scuttle.selfDev.restartedGen";
export const BACKEND_RESTART_DELAY_MS = 1500;

interface ThreadStatusLike {
  readonly status: { readonly kind: string };
}

export const hasRunningAgentTurn = (threads: ReadonlyArray<ThreadStatusLike>): boolean =>
  threads.some((thread) => thread.status.kind === "running");

export const shouldAckActiveBuild = (input: {
  readonly status: SelfDevStatus | null;
  readonly webBuildId: string;
  readonly ackedGenerationId: string | null;
}): string | null => {
  const build = input.status?.activeBuild ?? null;
  if (build === null || !build.pendingAck || build.webBuildId === null) return null;
  if (input.ackedGenerationId === build.generationId) return null;
  const isLoadedBuild =
    input.webBuildId === DEV_WEB_BUILD_ID || input.webBuildId === build.webBuildId;
  return isLoadedBuild ? build.generationId : null;
};

export type SelfDevReloadDecision =
  | { readonly kind: "none" }
  | { readonly kind: "reload-live"; readonly generationId: string }
  | { readonly kind: "reload-baseline" };

export const decideSelfDevReload = (input: {
  readonly status: SelfDevStatus | null;
  readonly webBuildId: string;
  readonly reloadedGenerationId: string | null;
  readonly liveLoaded: boolean;
}): SelfDevReloadDecision => {
  if (input.status === null || input.webBuildId === DEV_WEB_BUILD_ID) {
    return { kind: "none" };
  }

  const build = input.status.activeBuild;
  if (build === null || build.webBuildId === null) {
    return input.liveLoaded ? { kind: "reload-baseline" } : { kind: "none" };
  }

  if (build.webBuildId === input.webBuildId) return { kind: "none" };
  if (input.reloadedGenerationId === build.generationId) return { kind: "none" };

  return { kind: "reload-live", generationId: build.generationId };
};

export const isLiveBuildLoaded = (status: SelfDevStatus | null, webBuildId: string): boolean => {
  if (status === null || webBuildId === DEV_WEB_BUILD_ID) return false;
  const build = status.activeBuild;
  return build !== null && build.webBuildId === webBuildId;
};

export const pendingBackendRestartGeneration = (input: {
  readonly status: SelfDevStatus | null;
  readonly hasRunningTurns: boolean;
  readonly canRestartBackend: boolean;
  readonly attemptedGenerationId: string | null;
}): string | null => {
  const pending = input.status?.pendingServerBuild ?? null;
  if (input.status === null || pending === null) return null;
  if (input.status.state !== "pending-restart") return null;
  if (!input.status.canLiveRestartServer) return null;
  if (!input.status.settings.autoRestartServer) return null;
  if (!input.canRestartBackend) return null;
  if (input.hasRunningTurns) return null;
  if (input.attemptedGenerationId === pending.generationId) return null;
  return pending.generationId;
};

export const selfDevStatusLabel = (status: SelfDevStatus): string => {
  switch (status.state) {
    case "building":
      return "Building";
    case "verifying":
      return "Verifying";
    case "pending-restart":
      return "Restart pending";
    case "rolled-back":
      return "Rolled back";
    case "failed":
      return "Failed";
    case "applied":
      return "Live";
    case "idle": {
      if (status.activeBuild !== null) return "Live";
      if (status.pendingServerBuild !== null) return "Restart pending";
      return "Baseline";
    }
  }
};

export const selfDevIndicatorLabel = (status: SelfDevStatus): string => {
  switch (status.state) {
    case "building":
      return "Building live app…";
    case "verifying":
      return "Verifying live app…";
    case "failed":
      return "Live build failed";
    case "rolled-back":
      return "Live build rolled back";
    default:
      break;
  }

  if (status.pendingServerBuild !== null) {
    return status.canLiveRestartServer ? "Backend restart ready" : "Backend update pending";
  }

  const build = status.activeBuild;
  if (build !== null) {
    const branch = build.branch ?? build.headSha?.slice(0, 7) ?? "local build";
    return `Live · ${branch}`;
  }

  return selfDevStatusLabel(status);
};

export const shouldShowSelfDevIndicator = (status: SelfDevStatus | null): boolean => {
  if (status === null) return false;
  if (status.activeBuild !== null || status.pendingServerBuild !== null) return true;
  return (
    status.state === "building" ||
    status.state === "verifying" ||
    status.state === "failed" ||
    status.state === "rolled-back"
  );
};
