import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import type { DesktopBridge, DesktopUpdateState, UpdateOverview } from "@scuttle/contracts";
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

const trackBridge: DesktopBridge = {
  ...bridge,
  setUpdateTrack: (track) =>
    respond(`track:${track}`, desktopState({ status: "up-to-date", channel: track })),
};

const renderSection = async (desktop: boolean, host: DesktopBridge = bridge) => {
  if (desktop) Reflect.set(window, "scuttleDesktop", host);
  emit(hostState);
  const container = document.createElement("div");
  document.body.append(container);
  const root = client.createRoot(container);
  await act(async () => root.render(<section.UpdatesSection />));
  await act(async () => Bun.sleep(0));

  return {
    container,
    radio: (label: string) =>
      [...container.querySelectorAll<HTMLElement>('[role="radio"]')].find(
        (el) => el.textContent === label,
      ),
    button: (label: string) =>
      [...container.querySelectorAll("button")].find((el) => el.textContent?.includes(label)),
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
      for (const gone of ["Scuttle Web", "Scuttle Desktop", "Desktop app", "Web app", "stable"]) {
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

  test("update in-app without a download link when the host cannot auto-update", async () => {
    hostState = desktopState({ status: "idle" });
    onCheck = () =>
      respond(
        "check",
        desktopState({
          status: "available",
          latestVersion: "0.4.2",
          canAutoUpdate: false,
          releaseUrl: "https://github.com/aidan-neel/scuttle/releases/tag/v0.4.2",
        }),
      );
    const view = await renderSection(true);
    try {
      expect(view.container.textContent).not.toContain("Download v0.4.2");
      await act(async () => view.button("Update to v0.4.2")?.click());
      await act(async () => Bun.sleep(0));
      expect(calls).toEqual(["check", "download", "apply"]);
    } finally {
      await view.unmount();
    }
  });

  test("switch the release track in-app and badge the beta build", async () => {
    hostState = desktopState({ status: "up-to-date" });
    const view = await renderSection(true, trackBridge);
    try {
      expect(view.container.textContent).toContain("Release track");
      expect(view.radio("Stable")?.getAttribute("aria-checked")).toBe("true");
      expect(view.container.textContent).not.toContain("v0.4.1beta");

      await act(async () => view.radio("Beta")?.click());
      await act(async () => Bun.sleep(0));

      expect(calls).toEqual(["track:beta"]);
      expect(view.radio("Beta")?.getAttribute("aria-checked")).toBe("true");
      expect(view.container.textContent).toContain("v0.4.1beta");
    } finally {
      await view.unmount();
    }
  });

  test("switch to the nightly track and badge the build", async () => {
    hostState = desktopState({ status: "up-to-date" });
    const view = await renderSection(true, trackBridge);
    try {
      await act(async () => view.radio("Nightly")?.click());
      await act(async () => Bun.sleep(0));

      expect(calls).toEqual(["track:nightly"]);
      expect(view.radio("Nightly")?.getAttribute("aria-checked")).toBe("true");
      expect(view.radio("Stable")?.getAttribute("aria-checked")).toBe("false");
      expect(view.container.textContent).toContain("v0.4.1nightly");
    } finally {
      await view.unmount();
    }
  });

  test("lock the release track while an update downloads", async () => {
    hostState = desktopState({ status: "downloading", latestVersion: "0.4.2", progress: 42 });
    const view = await renderSection(true, trackBridge);
    try {
      await act(async () => view.radio("Beta")?.click());

      expect(view.radio("Beta")?.hasAttribute("data-disabled")).toBe(true);
      expect(calls).toEqual([]);
    } finally {
      await view.unmount();
    }
  });

  test("keep the release track switchable once an update is downloaded", async () => {
    hostState = desktopState({ status: "ready", latestVersion: "0.4.2", progress: 100 });
    const view = await renderSection(true, trackBridge);
    try {
      expect(view.radio("Beta")?.hasAttribute("data-disabled")).toBe(false);

      await act(async () => view.radio("Beta")?.click());
      await act(async () => Bun.sleep(0));

      expect(calls).toEqual(["track:beta"]);
    } finally {
      await view.unmount();
    }
  });

  test("turn automatic provider updates on, and lock the switch when the server blocks them", async () => {
    const serverFetch = globalThis.fetch;
    let overview: UpdateOverview = { ...OVERVIEW, providerAutoUpdate: "off" };
    const saved: unknown[] = [];
    Reflect.set(globalThis, "fetch", async (url: string | URL | Request, init?: RequestInit) => {
      if (!String(url).endsWith("/api/updates/settings")) return Response.json(overview);
      const body: unknown = JSON.parse(String(init?.body));
      saved.push(body);
      return Response.json(body);
    });
    const autoSwitch = (container: HTMLElement) =>
      container.querySelector<HTMLElement>('[aria-label="Update provider CLIs automatically"]');
    try {
      const view = await renderSection(false);
      expect(autoSwitch(view.container)?.getAttribute("aria-checked")).toBe("false");
      await act(async () => autoSwitch(view.container)?.click());
      await act(async () => Bun.sleep(0));
      expect(saved).toEqual([{ autoUpdateProviders: true }]);
      expect(autoSwitch(view.container)?.getAttribute("aria-checked")).toBe("true");
      await view.unmount();

      overview = { ...OVERVIEW, providerAutoUpdate: "blocked" };
      const blocked = await renderSection(false);
      expect(autoSwitch(blocked.container)?.hasAttribute("data-disabled")).toBe(true);
      expect(blocked.container.textContent).toContain("SCUTTLE_AUTO_UPDATE");
      await blocked.unmount();
    } finally {
      Reflect.set(globalThis, "fetch", serverFetch);
    }
  });

  test("show local build status without update controls on Scuttle Dev", async () => {
    hostState = desktopState({
      status: "unsupported",
      channel: "beta",
      canAutoUpdate: false,
      message: "Local dev builds are updated with bun run desktop:install.",
    });
    const view = await renderSection(true, trackBridge);
    try {
      const text = view.container.textContent ?? "";
      expect(text).toContain("Local build");
      expect(text).toContain("Local dev builds are updated with bun run desktop:install.");
      expect(text).not.toContain("Up to date");
      expect(text).not.toContain("Release track");
      expect(text).not.toContain("v0.4.1beta");
      expect(view.button("Check for updates")).toBeUndefined();
      expect(calls).toEqual([]);

      await act(async () => view.button("Check all")?.click());
      await act(async () => Bun.sleep(0));
      expect(calls).toEqual([]);
    } finally {
      await view.unmount();
    }
  });

  test("hide the release track when the host cannot switch it", async () => {
    hostState = desktopState({ status: "up-to-date" });
    const view = await renderSection(true);
    try {
      expect(view.container.textContent).not.toContain("Release track");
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
      const group = view.container.querySelector("section > .bg-panel");

      expect(group?.children).toHaveLength(1);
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

  test("keeps provider progress visible, retries a failed install and shows the new version", async () => {
    const provider = {
      providerId: "codex",
      providerKind: "codex",
      providerName: "Codex",
      currentVersion: "1.0.0",
      latestVersion: "1.1.0",
      status: "available",
      canSelfUpdate: true,
      updateMethod: "npm",
      checkedAt: CHECKED_AT,
    };
    const pending = Promise.withResolvers<Response>();
    let attempts = 0;
    Reflect.set(globalThis, "fetch", async (input: string | Request) => {
      const url = typeof input === "string" ? input : input.url;
      if (url.endsWith("/apply")) {
        attempts++;
        if (attempts === 1) return pending.promise;
        return Response.json({
          ok: true,
          target: "provider",
          reloadRequired: false,
          message: "Installed",
          providerStatus: { ...provider, currentVersion: "1.1.0", status: "up-to-date" },
        });
      }
      return Response.json({ ...OVERVIEW, providers: [provider] });
    });
    const view = await renderSection(false);
    try {
      expect(view.container.textContent).toContain("v1.0.0 → v1.1.0");
      await act(async () => view.button("Update")?.click());
      expect(view.container.textContent).toContain("Updating…");
      expect(view.button("Check all")?.disabled).toBe(true);
      await act(async () => {
        pending.resolve(
          Response.json({
            ok: false,
            target: "provider",
            reloadRequired: false,
            message: "Install failed",
          }),
        );
        await Bun.sleep(0);
      });
      expect(view.container.querySelector('[role="alert"]')?.textContent).toContain(
        "Install failed",
      );
      await act(async () => view.button("Retry update")?.click());
      await act(async () => Bun.sleep(0));
      expect(attempts).toBe(2);
      expect(view.container.textContent).toContain("Updated");
      expect(view.container.textContent).not.toContain("v1.0.0");
      expect(view.container.querySelector('[role="alert"]')).toBeNull();
    } finally {
      await view.unmount();
      Reflect.set(globalThis, "fetch", async () => Response.json(OVERVIEW));
    }
  });
});
