import { expect, test } from "bun:test";
import { useRouterState } from "@tanstack/react-router";
import { act } from "react";
import { OfflineConversation } from "../../../src/components/environment/OfflineConversation.tsx";
import { FleetProvider } from "../../../src/lib/fleet.tsx";
import { createWorkspaceController } from "../../../src/lib/workspaceController.ts";
import { cloudAgent, cloudThread, cloudTurn } from "../../support/cloudFleetFixtures.ts";
import {
  BUILD_BOX,
  buttonByText,
  nextTask,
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
  "/api/workspace": { status: 200, body: { projects: [], threads: [], agents: [], providers: [] } },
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
          <OfflineConversation
            subject={{ kind: "agent", agent: cloudAgent }}
            hostName="Studio Mac"
          />
        ) : (
          <OfflineConversation
            subject={{ kind: "thread", thread: cloudThread }}
            hostName="Studio Mac"
          />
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

const enterFolder = async (name: string) => {
  const selector = `input[aria-label="Folder on ${name}"]`;
  await waitForText(document.body, "Folder");
  for (let task = 0; task < 50 && !document.querySelector(selector); task++) await nextTask();
  const folder = document.querySelector<HTMLInputElement>(selector);
  if (!folder) throw new Error("Missing destination folder");
  const submit = document.querySelector<HTMLButtonElement>('button[type="submit"]');
  expect(submit?.disabled).toBe(true);
  await typeInto(folder, "/repo/release");
  await act(async () => submit?.click());
};

test("an offline agent shows its primary history and moves to this machine", async () => {
  setRoutes(routes);
  const host = await renderView("agent");
  expect(host.textContent).toContain(cloudAgent.instructionsMd);
  expect(host.textContent).toContain("Review pending");
  expect(host.textContent).toContain("Studio Mac is offline");
  expect(host.textContent).toContain("Diffs and tool output are on Studio Mac.");
  await click("Move to this machine");
  await waitForText(document.body, "This continues from");
  expect(document.querySelectorAll('[role="radio"]')).toHaveLength(2);
  const name = document.querySelector(
    '[role="radio"][aria-checked="true"] .text-body',
  )?.textContent;
  if (!name) throw new Error("Missing preselected machine");
  await enterFolder(name);
  await waitForText(host, "/bots/agent_1");
  expect(requests.filter((r) => r.url === "/api/cloud/threads/primary")).toHaveLength(1);
  expect(requests.find((r) => r.url === "/api/cloud/agents/agent_1/environment")?.body).toEqual({
    targetEnvironmentId: null,
    targetEnvironmentName: null,
    targetCwd: "/repo/release",
    expectedBindingVersion: 3,
  });
  expect(requests.filter((r) => r.url === "/api/cloud/agents").length).toBeGreaterThan(1);
});

test("synced thread history is read-only and moving opens the online destination", async () => {
  setRoutes(routes);
  const host = await renderView("thread");
  expect(host.textContent).toContain("Two checks left");
  expect(host.textContent).toContain(cloudTurn.userMessage);
  expect(host.textContent).toContain("Ready for review.");
  expect(host.querySelector("textarea,[contenteditable=true]")).toBeNull();

  await click("Move to this machine");
  await waitForText(document.body, "build-box");
  const radios = [...document.querySelectorAll<HTMLElement>('[role="radio"]')];
  await act(async () => radios.find((r) => r.textContent?.includes("build-box"))?.click());
  await enterFolder("build-box");
  await waitForText(host, "/threads/thread_1");
  expect(requests.find((r) => r.url === "/api/cloud/threads/thread_1/environment")?.body).toEqual({
    targetEnvironmentId: "env_1",
    targetEnvironmentName: "build-box",
    targetCwd: "/repo/release",
    expectedBindingVersion: 3,
  });
});

test("synced replies render markdown and use the last turn’s completion time", async () => {
  const completedAt = new Date().toISOString();
  setRoutes({
    ...routes,
    "/api/cloud/threads/thread_1": {
      status: 200,
      body: {
        thread: cloudThread,
        turns: [{ ...cloudTurn, assistantMessage: "**Ready**", completedAt }],
      },
    },
  });
  const host = await renderView("thread", "Ready");
  expect(host.querySelector("strong")?.textContent).toBe("Ready");
  expect(host.textContent).toContain(
    "continue from " + new Date(completedAt).toLocaleString(undefined, { timeStyle: "short" }),
  );
});

test("signed-out views do not fetch private records", async () => {
  setRoutes({ "/api/cloud/status": { status: 200, body: SIGNED_OUT } });
  await renderView("thread", "Sign in to Scuttle Connect");
  const cloudRequests = requests.map((r) => r.url).filter((url) => url.startsWith("/api/cloud/"));
  expect(cloudRequests).toEqual(["/api/cloud/status"]);
});
