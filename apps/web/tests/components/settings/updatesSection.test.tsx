import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import type {
  DesktopBridge,
  DesktopReleaseTrack,
  DesktopUpdateState,
  UpdateOverview,
} from "@scuttle/contracts";
import { act } from "react";

type SectionModule = typeof import("../../../src/components/settings/UpdatesSection.tsx");

const WORKSPACE = Bun.resolveSync("../../../src/lib/workspace.tsx", import.meta.dir);
const CHECKED_AT = "2026-12-08T00:00:00.000Z";
const original: Record<string, unknown> = {};
let section: SectionModule;
let client: typeof import("react-dom/client");

const OVERVIEW: UpdateOverview = {
  web: {
    component: "web",
    currentVersion: "0.4.1",
    status: "up-to-date",
    canSelfUpdate: false,
    source: "local",
    message: "Scuttle is up to date.",
    checkedAt: CHECKED_AT,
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
};

const desktopState = (overrides: Partial<DesktopUpdateState>): DesktopUpdateState => ({
  status: "up-to-date",
  currentVersion: "0.4.1",
  channel: "stable",
  track: "stable",
  canAutoUpdate: true,
  ...overrides,
});

let hostState = desktopState({ status: "idle" });
let emit: (state: DesktopUpdateState) => void = () => {};
const calls: string[] = [];
const respond = (kind: string, next: DesktopUpdateState) => {
  calls.push(kind);
  hostState = next;
  emit(next);
  return Promise.resolve(next);
};
let onCheck = () => respond("check", hostState);
let onDownload = () =>
  respond("download", desktopState({ status: "ready", latestVersion: "0.4.2", progress: 100 }));
let onSetTrack = (track: DesktopReleaseTrack) => respond(`track:${track}`, { ...hostState, track });

const bridge: DesktopBridge = {
  info: { platform: "darwin", appVersion: "0.4.1", serverUrl: "http://127.0.0.1:4312" },
  getDesktopInfo: async () => ({
    platform: "darwin",
    appVersion: "0.4.1",
    serverUrl: "http://127.0.0.1:4312",
  }),
  openExternal: async () => {},
  getUpdateState: async () => hostState,
  checkForDesktopUpdate: () => onCheck(),
  downloadDesktopUpdate: () => onDownload(),
  applyDesktopUpdate: async () => {
    calls.push("apply");
  },
  setUpdateTrack: (track) => onSetTrack(track),
  onUpdateStateChange: (listener) => {
    emit = listener;
    return () => {};
  },
};

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  Reflect.set(globalThis, "fetch", async () => Response.json(OVERVIEW));
  client = await import("react-dom/client");
  Object.assign(original, await import(WORKSPACE));
  await mock.module(WORKSPACE, () => ({
    ...original,
    useWorkspaceActions: () => ({ refreshWorkspace: async () => {} }),
  }));
  section = await import("../../../src/components/settings/UpdatesSection.tsx");
});

afterEach(() => {
  calls.length = 0;
  Reflect.deleteProperty(window, "scuttleDesktop");
});

afterAll(async () => {
  await mock.module(WORKSPACE, () => original);
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const renderSection = async (desktop: boolean) => {
  if (desktop) Reflect.set(window, "scuttleDesktop", bridge);
  emit(hostState);
  const container = document.createElement("div");
  document.body.append(container);
  const root = client.createRoot(container);
  await act(async () => root.render(<section.UpdatesSection />));
  await act(async () => Bun.sleep(0));

  return {
    container,
    button: (label: string) =>
      [...container.querySelectorAll("button")].find((el) => el.textContent?.includes(label)),
    radio: (label: string) =>
      [...container.querySelectorAll<HTMLElement>('[role="radio"]')].find(
        (el) => el.textContent === label,
      ),
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
};

describe("UpdatesSection", () => {
  test("show one Scuttle row and check for desktop updates on open", async () => {
    const errors = spyOn(console, "error");
    onCheck = () =>
      respond("check", desktopState({ status: "up-to-date", latestVersion: "0.4.1" }));
    const view = await renderSection(true);
    try {
      const text = view.container.textContent ?? "";
      expect(calls).toContain("check");
      expect(text).toContain("Scuttle");
      expect(text).toContain("v0.4.1");
      expect(text).toContain("Up to date");
      expect(view.button("Check for updates")).toBeDefined();
      for (const gone of ["Scuttle Web", "Scuttle Desktop", "Desktop app", "Web app"]) {
        expect(text).not.toContain(gone);
      }
      expect(errors).not.toHaveBeenCalled();
    } finally {
      errors.mockRestore();
      await view.unmount();
    }
  });

  test("download and restart in one click when an update is available", async () => {
    hostState = desktopState({ status: "idle" });
    onCheck = () => respond("check", desktopState({ status: "available", latestVersion: "0.4.2" }));
    const view = await renderSection(true);
    try {
      const update = view.button("Update to v0.4.2");
      expect(update).toBeDefined();
      await act(async () => update?.click());
      await act(async () => Bun.sleep(0));
      expect(calls).toEqual(["check", "download", "apply"]);
    } finally {
      await view.unmount();
    }
  });

  test("show live progress while the update downloads", async () => {
    hostState = desktopState({ status: "downloading", latestVersion: "0.4.2", progress: 42 });
    const view = await renderSection(true);
    try {
      expect(view.container.textContent).toContain("Downloading v0.4.2… 42%");
      expect(
        view.container.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow"),
      ).toBe("42");
      expect(calls).not.toContain("check");
    } finally {
      await view.unmount();
    }
  });

  test("keep the progress bar in the same group child as its row while downloading", async () => {
    hostState = desktopState({ status: "downloading", latestVersion: "0.4.2", progress: 42 });
    const view = await renderSection(true);
    try {
      const group = view.container.querySelector("section > .divide-y");

      expect(group?.children).toHaveLength(2);
      expect(group?.firstElementChild?.textContent).toContain("Downloading v0.4.2… 42%");
      expect(group?.firstElementChild?.querySelector('[role="progressbar"]')).not.toBeNull();
    } finally {
      await view.unmount();
    }
  });

  test("offer Retry instead of a dead end when the check fails", async () => {
    onCheck = () =>
      respond("check", desktopState({ status: "error", message: "Couldn't check for updates." }));
    hostState = desktopState({ status: "idle" });
    const view = await renderSection(true);
    try {
      expect(view.container.textContent).toContain("Couldn't check for updates.");
      expect(view.container.textContent).not.toContain("Check failed");
      expect(view.button("Retry")).toBeDefined();
    } finally {
      await view.unmount();
    }
  });

  test("offer a one-click in-app update from a dev build with no external download link", async () => {
    const dev = { currentVersion: "0.4.2-dev", channel: "dev" };
    hostState = desktopState({ ...dev, status: "idle" });
    onCheck = () =>
      respond("check", desktopState({ ...dev, status: "available", latestVersion: "0.5.1" }));
    const view = await renderSection(true);
    try {
      const text = view.container.textContent ?? "";
      expect(text).toContain("v0.4.2-dev");
      expect(view.button("Update to v0.5.1")).toBeDefined();
      expect(view.container.querySelector("a[href]")).toBeNull();
      expect(text).not.toMatch(/Download v/u);
      expect(text).not.toContain("GitHub");
      expect(text).toContain("Release track");
      expect(view.radio("Stable")?.getAttribute("aria-checked")).toBe("true");
      expect(view.radio("Beta")?.getAttribute("aria-checked")).toBe("false");
    } finally {
      await view.unmount();
    }
  });

  test("switch to the Beta track and re-check for updates on it", async () => {
    hostState = desktopState({ status: "idle" });
    onCheck = () =>
      respond("check", desktopState({ status: "up-to-date", latestVersion: "0.4.1" }));
    onSetTrack = (track) =>
      respond(
        `track:${track}`,
        desktopState({ track, status: "available", latestVersion: "0.6.0-beta.1" }),
      );
    const view = await renderSection(true);
    try {
      await act(async () => view.radio("Beta")?.click());
      await act(async () => Bun.sleep(0));

      expect(calls).toEqual(["check", "track:prerelease"]);
      expect(view.radio("Beta")?.getAttribute("aria-checked")).toBe("true");
      expect(view.container.textContent).toContain("Includes beta pre-releases");
      expect(view.button("Update to v0.6.0-beta.1")).toBeDefined();
    } finally {
      await view.unmount();
    }
  });

  test("label a return to the Stable track as a switch", async () => {
    hostState = desktopState({ currentVersion: "0.6.0-beta.1", status: "idle" });
    onCheck = () =>
      respond(
        "check",
        desktopState({
          currentVersion: "0.6.0-beta.1",
          status: "available",
          latestVersion: "0.5.1",
          switchesTrack: true,
        }),
      );
    const view = await renderSection(true);
    try {
      expect(view.button("Switch to v0.5.1")).toBeDefined();
    } finally {
      await view.unmount();
    }
  });

  test("explain a blocked install in the app and offer Check again", async () => {
    hostState = desktopState({ status: "idle" });
    onCheck = () =>
      respond(
        "check",
        desktopState({
          status: "available",
          latestVersion: "0.5.1",
          canAutoUpdate: false,
          releaseUrl: "https://github.com/aidan-neel/scuttle/releases/tag/v0.5.1",
          message: "Scuttle v0.5.1 is available. Move Scuttle to Applications, then check again.",
        }),
      );
    const view = await renderSection(true);
    try {
      const text = view.container.textContent ?? "";
      expect(text).toContain("Move Scuttle to Applications");
      expect(text).toContain("v0.5.1 available");
      expect(view.button("Check again")).toBeDefined();
      expect(view.container.querySelector("a[href]")).toBeNull();
      expect(text).not.toMatch(/Download/u);
    } finally {
      await view.unmount();
    }
  });

  test("drive the same row from the server overview in a browser", async () => {
    Reflect.set(globalThis, "fetch", async () =>
      Response.json({
        ...OVERVIEW,
        web: { ...OVERVIEW.web, status: "reload-required", canSelfUpdate: true },
      }),
    );
    const view = await renderSection(false);
    try {
      expect(view.button("Reload to update")).toBeDefined();
      expect(view.container.textContent).not.toContain("Scuttle Web");
    } finally {
      await view.unmount();
    }
  });
});
