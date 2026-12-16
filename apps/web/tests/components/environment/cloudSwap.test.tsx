import { expect, spyOn, test } from "bun:test";
import { useRouterState } from "@tanstack/react-router";
import { act } from "react";
import { CloudConversation } from "../../../src/components/environment/CloudConversation.tsx";
import { FleetProvider } from "../../../src/lib/fleet.tsx";
import { createWorkspaceController } from "../../../src/lib/workspaceController.ts";
import { cloudAgent, cloudThread, cloudTurn } from "../../support/cloudFleetFixtures.ts";
import {
  BUILD_BOX,
  buttonByText,
  renderComponent,
  requests,
  setRoutes,
  SIGNED_IN,
  SIGNED_OUT,
  typeInto,
  useCloudSettingsHarness,
  waitForText,
} from "../../support/cloudSettingsHarness.tsx";
import { TEST_TIME } from "../../support/workspaceFixtures.ts";

useCloudSettingsHarness();

const routes = {
  "/api/cloud/status": { status: 200, body: SIGNED_IN },
  "/api/environments": {
    status: 200,
    body: {
      selfEnvironmentId: "self",
      environments: [
        { ...BUILD_BOX, id: "env_sleep", name: "Studio Mac", status: "offline" },
        BUILD_BOX,
      ].map((environment) => ({ environment, isSelf: false, connection: { kind: "idle" } })),
    },
  },
  "/api/cloud/agents": { status: 200, body: { agents: [cloudAgent], syncedAt: TEST_TIME } },
  "/api/cloud/threads": { status: 200, body: { threads: [cloudThread], syncedAt: TEST_TIME } },
  "/api/cloud/threads/primary": {
    status: 200,
    body: {
      thread: { ...cloudThread, id: "primary", agentId: cloudAgent.id },
      turns: [{ ...cloudTurn, threadId: "primary" }],
    },
  },
  "/api/cloud/threads/thread_1": { status: 200, body: { thread: cloudThread, turns: [cloudTurn] } },
  "/api/cloud/agents/agent_1/environment": {
    status: 200,
    body: { ...cloudAgent, environmentId: "self", bindingVersion: 4 },
  },
  "/api/cloud/threads/thread_1/environment": {
    status: 200,
    body: { ...cloudThread, environmentId: "env_1", bindingVersion: 4 },
  },
};

const renderView = (kind: "agent" | "thread", text = cloudTurn.assistantMessage) => {
  const local = createWorkspaceController({ kind: "local" });

  return renderComponent(function View() {
    const path = useRouterState({ select: (s) => s.location.pathname });

    return (
      <FleetProvider local={local}>
        <output>{path}</output>
        {kind === "agent" ? (
          <CloudConversation agentId={cloudAgent.id} />
        ) : (
          <CloudConversation threadId={cloudThread.id} />
        )}
      </FleetProvider>
    );
  }, text);
};

const click = async (label: string) => {
  const button = buttonByText(document.body, label);
  if (!button) throw new Error(`Missing button ${label}`);
  await act(async () => button.click());
};

test("an offline agent shows its primary history and swaps to this machine", async () => {
  setRoutes(routes);
  const host = await renderView("agent");
  expect(host.textContent).toContain(cloudAgent.instructionsMd);
  expect(host.textContent).toContain("Review pending");
  expect(host.textContent).toContain("Studio Mac is offline");

  await click("Swap environment…");
  await waitForText(document.body, "build-box");
  expect(document.querySelectorAll('[role="radio"]')).toHaveLength(2);
  const fetchSpy = spyOn(globalThis, "fetch");
  try {
    await click("Confirm swap");
    expect(fetchSpy).toHaveBeenCalledWith(
      "/api/cloud/agents/agent_1/environment",
      expect.objectContaining({ method: "POST" }),
    );
  } finally {
    fetchSpy.mockRestore();
  }
  await waitForText(host, "/agents/agent_1");
  expect(requests.find((r) => r.url === "/api/cloud/agents/agent_1/environment")?.body).toEqual({
    targetEnvironmentId: null,
    expectedBindingVersion: 3,
  });
  expect(requests.filter((r) => r.url === "/api/cloud/agents")).toHaveLength(2);
});

test("synced thread history is read-only and swapping opens the online destination", async () => {
  setRoutes(routes);
  const host = await renderView("thread");
  expect(host.textContent).toContain("Two checks left");
  expect(host.textContent).toContain(cloudTurn.userMessage);
  expect(host.textContent).toContain("Ready for review.");
  expect(host.querySelector("textarea,[contenteditable=true]")).toBeNull();

  await click("Swap environment…");
  await waitForText(document.body, "build-box");
  const radios = [...document.querySelectorAll<HTMLElement>('[role="radio"]')];
  await act(async () => radios.find((r) => r.textContent?.includes("build-box"))?.click());
  await click("Change");
  const folder = document.querySelector<HTMLInputElement>(
    'input[aria-label="Folder on build-box"]',
  );
  if (!folder) throw new Error("Missing destination folder input");
  await typeInto(folder, "/repo/release");
  await click("Confirm swap");
  await waitForText(host, "/e/env_1/threads/thread_1");
  expect(requests.find((r) => r.url === "/api/cloud/threads/thread_1/environment")?.body).toEqual({
    targetEnvironmentId: "env_1",
    targetEnvironmentName: "build-box",
    targetCwd: "/repo/release",
    expectedBindingVersion: 3,
  });
});

test("an unavailable list does not block the other list and focus refreshes the profile", async () => {
  setRoutes({ ...routes, "/api/cloud/threads": { status: 404 } });
  const host = await renderView("agent");
  const next = { ...cloudAgent, name: "New name" };
  setRoutes({
    ...routes,
    "/api/cloud/agents": { status: 200, body: { agents: [next], syncedAt: TEST_TIME } },
  });
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });
  await waitForText(host, next.name);
  expect(requests.filter((r) => r.url === "/api/cloud/threads")).toHaveLength(2);
});

test("signed-out views do not fetch private records", async () => {
  setRoutes({ "/api/cloud/status": { status: 200, body: SIGNED_OUT } });
  await renderView("thread", "Sign in to Scuttle Connect");
  expect(requests.map((r) => r.url)).toEqual(["/api/cloud/status"]);
});
