import * as FS from "node:fs";
import * as Path from "node:path";
import type { SelfDevActiveBuild, SelfDevLayer } from "@scuttle/contracts";
import type { BuildState } from "./selfDevStore.ts";

type Build = SelfDevActiveBuild | null;
const layers = (web: boolean, server: boolean): SelfDevLayer[] => {
  const result: SelfDevLayer[] = [];
  if (web) result.push("web");
  if (server) result.push("server");
  return result;
};

const withWeb = (server: SelfDevActiveBuild, web: Build): SelfDevActiveBuild => ({
  ...server,
  webBuildId: web?.webBuildId ?? null,
  webDistDir: web?.webDistDir ?? null,
  pendingAck: web?.pendingAck ?? false,
  layers: layers(!!web?.webDistDir, true),
});

export const stageBuild = (state: BuildState, candidate: SelfDevActiveBuild): BuildState => {
  const web = candidate.webDistDir !== null;
  const previous = state.activeBuild;
  const activeBuild = web
    ? {
        ...candidate,
        serverScriptPath: previous?.serverScriptPath ?? null,
        layers: layers(true, !!previous?.serverScriptPath),
      }
    : previous;
  const server = candidate.serverScriptPath ? candidate : state.pendingServerBuild;
  const pendingServerBuild = server ? withWeb(server, activeBuild) : null;

  return {
    ...state,
    activeBuild,
    pendingServerBuild,
    previousWebBuild: web ? previous : null,
    state: pendingServerBuild ? "pending-restart" : "applied",
  };
};

export const acknowledge = (state: BuildState): BuildState => {
  const { activeBuild, pendingServerBuild } = state;
  return {
    ...state,
    previousWebBuild: null,
    activeBuild: activeBuild && { ...activeBuild, pendingAck: false },
    pendingServerBuild: pendingServerBuild && { ...pendingServerBuild, pendingAck: false },
  };
};

export const restoreWeb = (
  state: BuildState,
  swap: (dir: string | null) => boolean,
  reason: string,
): BuildState => {
  const { activeBuild, pendingServerBuild, previousWebBuild } = state;
  let web = previousWebBuild;
  if (!web?.webDistDir || !swap(web.webDistDir)) {
    swap(null);
    web = null;
  }
  const active = activeBuild?.serverScriptPath ? withWeb(activeBuild, web) : web;
  const pending =
    pendingServerBuild?.generationId === activeBuild?.generationId ? null : pendingServerBuild;

  return {
    ...state,
    state: "rolled-back",
    lastError: reason,
    previousWebBuild: null,
    activeBuild: active,
    pendingServerBuild: pending && withWeb(pending, web),
  };
};

export const reconcile = (
  state: BuildState,
  activeId: string | null,
  reason: string | null,
  swap: (dir: string | null) => boolean,
): BuildState => {
  const pending = state.pendingServerBuild;
  if (reason !== null) {
    const active = state.activeBuild;
    state = {
      ...state,
      state: "rolled-back",
      lastError: reason,
      pendingServerBuild: null,
      activeBuild: active?.webDistDir
        ? { ...active, serverScriptPath: null, layers: ["web"] }
        : null,
    };
  } else if (pending && pending.generationId === activeId) {
    state = {
      ...state,
      state: "applied",
      activeBuild: pending,
      pendingServerBuild: null,
      lastError: null,
    };
  } else if (state.state === "building" || state.state === "verifying") {
    state = {
      ...state,
      state: "failed",
      lastError: "The previous build was interrupted. Apply again.",
    };
  }

  const dir = state.activeBuild?.webDistDir;
  if (dir && (!FS.existsSync(dir) || !swap(dir)))
    return restoreWeb(state, swap, "Staged web assets are unavailable. Apply again.");
  return state;
};

export const retainedGenerations = (state: BuildState, root: string, activeId: string | null) => {
  const ids = new Set<string>();
  if (activeId) ids.add(activeId);
  for (const build of [state.activeBuild, state.previousWebBuild, state.pendingServerBuild]) {
    if (!build) continue;
    ids.add(build.generationId);
    for (const path of [build.serverScriptPath, build.webDistDir]) {
      if (path) ids.add(Path.relative(root, path).split(Path.sep)[0] ?? "");
    }
  }
  return ids;
};
