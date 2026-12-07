import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import type { ConnectionState } from "@scuttle/client-runtime";
import { act } from "react";
import { filterSettingsGroups } from "../../../src/components/settings/sectionSearch.ts";

type SectionModule = typeof import("../../../src/components/settings/BackendSection.tsx");

const CONNECTED: ConnectionState = {
  kind: "connected",
  health: {
    status: "ok",
    service: "scuttle-server",
    version: "0.1.0-test",
    uptimeMs: 90 * 60_000,
    databaseReady: true,
    timestamp: "2026-12-03T00:00:00.000Z",
    platform: "linux",
  },
};

const WORKSPACE = Bun.resolveSync("../../../src/lib/workspace.tsx", import.meta.dir);
const CONNECTION = Bun.resolveSync("../../../src/lib/useServerConnection.ts", import.meta.dir);
const originals: Record<string, Record<string, unknown>> = {};
let section: SectionModule;
let client: typeof import("react-dom/client");

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  for (const path of [WORKSPACE, CONNECTION]) originals[path] = { ...(await import(path)) };
  await mock.module(WORKSPACE, () => ({
    ...originals[WORKSPACE],
    useWorkspace: () => ({ providers: [] }),
    useWorkspaceSelector: (
      selector: (state: { readonly providers: ReadonlyArray<never> }) => unknown,
    ) => selector({ providers: [] }),
  }));
  await mock.module(CONNECTION, () => ({ useServerConnection: () => CONNECTED }));
  section = await import("../../../src/components/settings/BackendSection.tsx");
});

afterAll(async () => {
  for (const path of [WORKSPACE, CONNECTION]) await mock.module(path, () => originals[path]);
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const sectionIds = (query: string) =>
  filterSettingsGroups(query).flatMap((group) => group.sections.map((entry) => entry.id));

describe("BackendSection", () => {
  test("render the app and server groups with no Limits group", async () => {
    const errors = spyOn(console, "error");
    const container = document.createElement("div");
    document.body.append(container);
    const root = client.createRoot(container);
    try {
      await act(async () => root.render(<section.BackendSection />));
      const html = container.innerHTML;

      expect(html).toContain("Local server");
      expect(html).toContain("0.1.0-test");
      for (const gone of ["Limits", "budget", "SCUTTLE_", "Review rounds", "of $"])
        expect(html).not.toContain(gone);
      expect(errors).not.toHaveBeenCalled();
    } finally {
      errors.mockRestore();
      await act(async () => root.unmount());
      container.remove();
    }
  });

  test.each(["budget", "cap", "review rounds", "spend"])(
    "leave Environment out of a search for %s",
    (query) => {
      expect(sectionIds(query)).not.toContain("environment");
    },
  );
});
