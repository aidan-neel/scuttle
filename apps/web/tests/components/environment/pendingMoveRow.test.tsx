import { expect, test } from "bun:test";
import { EnvironmentBinding, type Thread } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { act } from "react";
import { PendingMoveRow } from "../../../src/components/environment/MoveRow.tsx";
import {
  buttonByText,
  renderComponent,
  requests,
  setRoutes,
  useCloudSettingsHarness,
  waitForText,
} from "../../support/cloudSettingsHarness.tsx";
import { makeThread } from "../../support/workspaceFixtures.ts";

useCloudSettingsHarness();

const MOVE_URL = "/api/threads/t1/environment-move";
const BUILD = Schema.decodeUnknownSync(EnvironmentBinding)({ id: "env_1", name: "build-box" });
const RUNNING = { kind: "running", startedAt: "2026-12-07T00:00:00Z", phase: "working" } as const;
const WAITING = { to: BUILD, targetCwd: "/srv/app", queuedAt: "2026-12-07T00:00:00Z" };
const FAILED = { ...WAITING, failure: "The disk on build-box is full." };

const renderRow = (thread: Partial<Thread>, text: string) =>
  renderComponent(() => <PendingMoveRow thread={makeThread("t1", thread)} />, text);

const click = async (host: HTMLElement, label: string) => {
  await act(async () => buttonByText(host, label)?.click());
};

const sent = () => requests.filter(({ url }) => url === MOVE_URL).map(({ body }) => body);

test("a queued move says when it happens and can be cancelled", async () => {
  const host = await renderRow(
    { status: RUNNING, pendingEnvironmentMove: WAITING },
    "Moves to build-box when this turn ends",
  );
  await click(host, "Cancel");

  expect(sent()).toEqual([{ targetEnvironmentId: null }]);
  expect(host.querySelector('[role="status"]')).not.toBeNull();
});

test("a move under way says so", async () => {
  const host = await renderRow({ pendingEnvironmentMove: WAITING }, "Moving to build-box…");

  expect(host.querySelector('[data-pending-move="moving"]')).not.toBeNull();
});

test("a failed move shows why and tries again with the same place", async () => {
  const host = await renderRow({ pendingEnvironmentMove: FAILED }, FAILED.failure);
  await click(host, "Try again");

  expect(sent()).toEqual([{ targetEnvironmentId: "env_1", targetCwd: "/srv/app" }]);
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
});

test("a failed move can be dropped, so the conversation stays", async () => {
  const host = await renderRow({ pendingEnvironmentMove: FAILED }, FAILED.failure);
  await click(host, "Stay here");

  expect(sent()).toEqual([{ targetEnvironmentId: null }]);
});

test("a retry that fails right away shows the new reason", async () => {
  setRoutes({ [MOVE_URL]: { status: 503, body: { error: "build-box isn't answering." } } });
  const host = await renderRow({ pendingEnvironmentMove: FAILED }, FAILED.failure);
  await click(host, "Try again");

  await waitForText(host, "build-box isn't answering.");
});

test("shows nothing without a pending move", async () => {
  const host = await renderComponent(
    () => (
      <>
        <p>ready</p>
        <PendingMoveRow thread={makeThread("t1")} />
      </>
    ),
    "ready",
  );

  expect(host.querySelector("[data-pending-move]")).toBeNull();
});
