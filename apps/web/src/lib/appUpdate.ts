import type { DesktopReleaseTrack, DesktopUpdateState, UpdateOverview } from "@scuttle/contracts";
import { useSyncExternalStore } from "react";
import { getDesktopBridge } from "./desktopBridge.ts";

export type ScuttleUpdateView =
  | { readonly kind: "checking" }
  | { readonly kind: "up-to-date" }
  | { readonly kind: "error"; readonly message: string }
  | {
      readonly kind: "install";
      readonly version: string | undefined;
      readonly switchesTrack: boolean;
    }
  | { readonly kind: "blocked"; readonly version: string | undefined }
  | {
      readonly kind: "downloading";
      readonly version: string | undefined;
      readonly progress: number | undefined;
    }
  | { readonly kind: "restart" }
  | { readonly kind: "restarting" }
  | { readonly kind: "reload" }
  | { readonly kind: "self-update" }
  | {
      readonly kind: "manual";
      readonly version: string | undefined;
      readonly releaseUrl: string | undefined;
    };

const desktopView = (state: DesktopUpdateState | null): ScuttleUpdateView => {
  switch (state?.status) {
    case undefined:
    case "idle":
    case "checking":
      return { kind: "checking" };
    case "available":
      return state.canAutoUpdate
        ? {
            kind: "install",
            version: state.latestVersion,
            switchesTrack: state.switchesTrack === true,
          }
        : { kind: "blocked", version: state.latestVersion };
    case "downloading":
      return { kind: "downloading", version: state.latestVersion, progress: state.progress };
    case "ready":
      return { kind: "restart" };
    case "applying":
      return { kind: "restarting" };
    case "error":
      return { kind: "error", message: state.message ?? "Couldn't check for updates." };
    default:
      return { kind: "up-to-date" };
  }
};

const browserView = (overview: UpdateOverview | null): ScuttleUpdateView => {
  if (overview === null) return { kind: "checking" };

  const { web, desktop } = overview;
  if (web.status === "reload-required") return { kind: "reload" };
  if (web.status === "available" && web.canSelfUpdate) return { kind: "self-update" };

  const release = [web, desktop].find((part) => part.status === "available" && part.releaseUrl);
  return release === undefined
    ? { kind: "up-to-date" }
    : { kind: "manual", version: release.latestVersion, releaseUrl: release.releaseUrl };
};

export const resolveScuttleUpdate = (input: {
  readonly isDesktop: boolean;
  readonly desktopState: DesktopUpdateState | null;
  readonly overview: UpdateOverview | null;
}): ScuttleUpdateView =>
  input.isDesktop ? desktopView(input.desktopState) : browserView(input.overview);

const SIDEBAR_KINDS: ReadonlySet<ScuttleUpdateView["kind"]> = new Set([
  "install",
  "blocked",
  "downloading",
  "restart",
  "restarting",
  "reload",
  "self-update",
  "manual",
]);

export const isSidebarUpdateVisible = (view: ScuttleUpdateView): boolean =>
  SIDEBAR_KINDS.has(view.kind) &&
  ((view.kind !== "manual" && view.kind !== "blocked") || view.version !== undefined);

interface UpdateSnapshot {
  readonly desktopState: DesktopUpdateState | null;
  readonly overview: UpdateOverview | null;
}

let snapshot: UpdateSnapshot = { desktopState: null, overview: null };
let bridgeConnected = false;
let installing: Promise<void> | null = null;
const listeners = new Set<() => void>();

const publish = (next: Partial<UpdateSnapshot>) => {
  snapshot = { ...snapshot, ...next };
  for (const listener of listeners) listener();
};

export const setDesktopUpdateState = (desktopState: DesktopUpdateState) =>
  publish({ desktopState });

export const setUpdateOverview = (overview: UpdateOverview) => publish({ overview });

const connectBridge = () => {
  const bridge = getDesktopBridge();
  if (bridgeConnected || bridge === null) return;

  bridgeConnected = true;
  bridge.onUpdateStateChange?.(setDesktopUpdateState);
  void bridge.getUpdateState?.().then(setDesktopUpdateState);
};

const subscribe = (listener: () => void) => {
  connectBridge();
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
};

export const useUpdateSnapshot = (): UpdateSnapshot =>
  useSyncExternalStore(subscribe, () => snapshot);

export const getUpdateSnapshot = (): UpdateSnapshot => snapshot;

export const checkDesktopUpdate = async (): Promise<void> => {
  const check = getDesktopBridge()?.checkForDesktopUpdate;
  if (check === undefined) return;

  setDesktopUpdateState(await check());
};

export const setDesktopUpdateTrack = async (track: DesktopReleaseTrack): Promise<void> => {
  const setTrack = getDesktopBridge()?.setUpdateTrack;
  if (setTrack === undefined) return;

  const previous = snapshot.desktopState;
  if (previous !== null) setDesktopUpdateState({ ...previous, track });
  try {
    setDesktopUpdateState(await setTrack(track));
  } catch (error) {
    if (previous !== null) setDesktopUpdateState(previous);
    throw error;
  }
};

const runInstall = async (): Promise<void> => {
  const bridge = getDesktopBridge();
  if (bridge?.downloadDesktopUpdate === undefined || bridge.applyDesktopUpdate === undefined)
    return;

  let state = snapshot.desktopState;
  if (state?.status === "available" && state.canAutoUpdate) {
    state = await bridge.downloadDesktopUpdate();
    setDesktopUpdateState(state);
  }
  if (state?.status === "ready") await bridge.applyDesktopUpdate();
};

export const installDesktopUpdate = (): Promise<void> => {
  installing ??= runInstall().finally(() => {
    installing = null;
  });

  return installing;
};
