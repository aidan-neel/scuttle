import { describe, expect, test } from "bun:test";
import type { DesktopUpdateState, UpdateOverview } from "@scuttle/contracts";
import { isSidebarUpdateVisible, resolveScuttleUpdate } from "../../src/lib/appUpdate.ts";

const CHECKED_AT = "2026-12-08T00:00:00.000Z";

const desktop = (overrides: Partial<DesktopUpdateState>): DesktopUpdateState => ({
  status: "up-to-date",
  currentVersion: "0.4.1",
  channel: "stable",
  track: "stable",
  canAutoUpdate: true,
  ...overrides,
});

const overview = (web: Partial<UpdateOverview["web"]>): UpdateOverview => ({
  web: {
    component: "web",
    currentVersion: "0.4.1",
    status: "up-to-date",
    canSelfUpdate: false,
    source: "local",
    checkedAt: CHECKED_AT,
    ...web,
  },
  desktop: {
    component: "desktop",
    currentVersion: "0.4.1",
    status: "up-to-date",
    canSelfUpdate: false,
    source: "github-release",
    checkedAt: CHECKED_AT,
  },
  providers: [],
  checkedAt: CHECKED_AT,
});

const inDesktop = (state: DesktopUpdateState | null) =>
  resolveScuttleUpdate({ isDesktop: true, desktopState: state, overview: null });

const inBrowser = (value: UpdateOverview | null) =>
  resolveScuttleUpdate({ isDesktop: false, desktopState: null, overview: value });

describe("resolveScuttleUpdate", () => {
  test("map each desktop status to one Scuttle action", () => {
    expect(inDesktop(null)).toEqual({ kind: "checking" });
    expect(inDesktop(desktop({ status: "available", latestVersion: "0.4.2" }))).toEqual({
      kind: "install",
      version: "0.4.2",
      switchesTrack: false,
    });
    expect(
      inDesktop(desktop({ status: "available", latestVersion: "0.5.1", switchesTrack: true })),
    ).toEqual({ kind: "install", version: "0.5.1", switchesTrack: true });
    expect(inDesktop(desktop({ status: "downloading", progress: 30 }))).toMatchObject({
      kind: "downloading",
      progress: 30,
    });
    expect(inDesktop(desktop({ status: "ready" }))).toEqual({ kind: "restart" });
    expect(inDesktop(desktop({ status: "applying" }))).toEqual({ kind: "restarting" });
    expect(inDesktop(desktop({ status: "error", message: "offline" }))).toEqual({
      kind: "error",
      message: "offline",
    });
    expect(inDesktop(desktop({ status: "unsupported" }))).toEqual({ kind: "up-to-date" });
  });

  test("map the browser overview to reload, self-update, or a release download", () => {
    expect(inBrowser(null)).toEqual({ kind: "checking" });
    expect(inBrowser(overview({ status: "reload-required", canSelfUpdate: true }))).toEqual({
      kind: "reload",
    });
    expect(inBrowser(overview({ status: "available", canSelfUpdate: true }))).toEqual({
      kind: "self-update",
    });
    expect(
      inBrowser(
        overview({
          status: "available",
          latestVersion: "0.4.2",
          releaseUrl: "https://github.com/aidan-neel/scuttle/releases/tag/v0.4.2",
        }),
      ),
    ).toMatchObject({ kind: "manual", version: "0.4.2" });
    expect(inBrowser(overview({}))).toEqual({ kind: "up-to-date" });
  });
});

describe("desktop updates stay in the app", () => {
  test("map a blocked desktop update to an in-app status, never a release download", () => {
    const view = inDesktop(
      desktop({
        status: "available",
        latestVersion: "0.5.1",
        canAutoUpdate: false,
        releaseUrl: "https://github.com/aidan-neel/scuttle/releases/tag/v0.5.1",
      }),
    );

    expect(view).toEqual({ kind: "blocked", version: "0.5.1" });
    expect(view).not.toHaveProperty("releaseUrl");
  });
});

describe("isSidebarUpdateVisible", () => {
  test("hide the sidebar button unless an update is actionable", () => {
    expect(isSidebarUpdateVisible({ kind: "up-to-date" })).toBe(false);
    expect(isSidebarUpdateVisible({ kind: "checking" })).toBe(false);
    expect(isSidebarUpdateVisible({ kind: "error", message: "offline" })).toBe(false);
    expect(
      isSidebarUpdateVisible({ kind: "manual", version: undefined, releaseUrl: undefined }),
    ).toBe(false);
    expect(isSidebarUpdateVisible({ kind: "blocked", version: undefined })).toBe(false);
    expect(isSidebarUpdateVisible({ kind: "blocked", version: "0.5.1" })).toBe(true);
    expect(
      isSidebarUpdateVisible({ kind: "install", version: "0.4.2", switchesTrack: false }),
    ).toBe(true);
    expect(isSidebarUpdateVisible({ kind: "reload" })).toBe(true);
  });
});
