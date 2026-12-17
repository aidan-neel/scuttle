import { expect, test } from "bun:test";
import { OfflineDock } from "../../../src/components/environment/OfflineDock.tsx";
import { syncedThrough } from "../../../src/components/environment/environmentClient.ts";
import { cloudThread, cloudTurn } from "../../support/cloudFleetFixtures.ts";
import { renderComponent, useCloudSettingsHarness } from "../../support/cloudSettingsHarness.tsx";

useCloudSettingsHarness();

test("the dock explains reconnection without an action when no destination is reachable", async () => {
  const host = await renderComponent(
    () => <OfflineDock record={cloudThread} hostName="Studio Mac" syncedLabel="10:38 AM" />,
    "Studio Mac is offline",
  );
  expect(host.textContent).toContain("This conversation resumes when Studio Mac reconnects.");
  expect(host.querySelector("button")).toBeNull();
});

test("the last synced turn is determined by sequence and falls back to the record timestamp", () => {
  const date = new Date("2024-01-01T00:00:00Z");
  const latest = { ...cloudTurn, seq: 2, completedAt: date.toISOString() };
  const expected = date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  expect(syncedThrough(cloudThread, [latest, cloudTurn])).toBe(expected);
  expect(syncedThrough({ ...cloudThread, updatedAt: date.toISOString() }, [])).toBe(expected);
});
