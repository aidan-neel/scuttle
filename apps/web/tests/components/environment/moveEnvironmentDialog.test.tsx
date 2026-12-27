import { describe, expect, test } from "bun:test";
import { EnvironmentBinding, type HealthStatus, type Thread } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { act } from "react";
import { MoveEnvironmentDialog } from "../../../src/components/environment/MoveEnvironmentDialog.tsx";
import { setLocalHealth } from "../../../src/lib/useLocalMachine.ts";
import {
  BUILD_BOX,
  buttonByText,
  nextTask,
  type Reply,
  renderComponent,
  requests,
  setRoutes,
  SIGNED_IN,
  SIGNED_OUT,
  SSH_HOST,
  typeInto,
  useCloudSettingsHarness,
  waitForText,
} from "../../support/cloudSettingsHarness.tsx";
import { makeThread } from "../../support/workspaceFixtures.ts";

useCloudSettingsHarness();

const HEALTH: HealthStatus = {
  status: "ok",
  service: "scuttle-server",
  version: "1.0.0",
  uptimeMs: 1,
  databaseReady: true,
  timestamp: "2026-12-07T00:00:00Z",
  platform: "linux",
  hostname: "homeserver",
};

const OFFLINE_BOX = {
  ...BUILD_BOX,
  id: "env_2",
  name: "macbook-pro",
  status: "offline",
  lastSeenAt: null,
};

const MOVE_URL = "/api/threads/t1/environment-move";
const READY = {
  kind: "ready",
  isRunning: false,
  activeWorkers: 0,
  uncommittedFiles: 0,
  unpushedCommits: 0,
  queuedWithAttachments: 0,
  webhooks: 0,
  watchedForges: [],
  triagesIssues: false,
};
const RUNNING = { kind: "running", startedAt: HEALTH.timestamp, phase: "working" } as const;
const BUILD = Schema.decodeUnknownSync(EnvironmentBinding)({ id: "env_1", name: "build-box" });

const matched = (id: string, path: string) => ({
  status: 200,
  body: {
    kind: "resolved",
    matchedBy: "git-remote",
    project: { id, name: "App", path, cloudProjectId: "git1", isScratch: false },
    alternatives: [],
  },
});

const signedIn = (environments: ReadonlyArray<unknown>, more: Record<string, Reply> = {}) =>
  setRoutes({
    "/api/cloud/status": { status: 200, body: SIGNED_IN },
    "/api/cloud/environments": { status: 200, body: { environments } },
    "/api/projects/resolve": matched("p1", "/repo/app"),
    "/api/environments/env_1/proxy/api/projects/resolve": matched("p2", "/srv/app"),
    [`GET ${MOVE_URL}`]: { status: 200, body: READY },
    ...more,
  });

const renderDialog = async ({
  thread = {},
  environmentId,
}: { readonly thread?: Partial<Thread>; readonly environmentId?: string } = {}) => {
  setLocalHealth(HEALTH);
  const closes: boolean[] = [];
  const subject = {
    kind: "thread" as const,
    thread: makeThread("t1", { title: "Agent", cwd: "/repo/app", ...thread }),
    ...(environmentId && { environmentId }),
  };
  await renderComponent(
    () => (
      <>
        <p>ready</p>
        <MoveEnvironmentDialog subject={subject} open onOpenChange={(open) => closes.push(open)} />
      </>
    ),
    "ready",
  );
  await waitForText(document.body, "Move Agent");

  return closes;
};

const radios = () => [...document.querySelectorAll<HTMLElement>('[role="radio"]')];
const checked = () => radios().find((radio) => radio.getAttribute("aria-checked") === "true");
const moveButton = () => document.querySelector<HTMLButtonElement>('button[type="submit"]');
const notes = () => document.querySelector('[aria-label="Before you move"]')?.textContent;
const moves = () =>
  requests.filter(({ method, url }) => method === "POST" && url === MOVE_URL).map((r) => r.body);

const pickRadio = async (name: string) => {
  await act(async () =>
    radios()
      .find((radio) => radio.textContent?.includes(name))
      ?.click(),
  );
  await nextTask();
};

const confirm = async () => {
  for (let task = 0; task < 50 && moveButton()?.disabled; task++) await nextTask();
  await act(async () => moveButton()?.click());
};

/** Opens the folder menu and picks an entry. */
const pickFolder = async (label: string) => {
  const trigger = document.querySelector<HTMLButtonElement>(
    'button[aria-label^="Folder on build-box: "]',
  );
  await act(async () => trigger?.click());
  await waitForText(document.body, label);
  const item = [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find((entry) =>
    entry.textContent?.includes(label),
  );
  await act(async () => item?.click());
  await nextTask();
};

describe("choosing a machine", () => {
  test("starts on the only reachable machine and its matching project", async () => {
    signedIn([OFFLINE_BOX, BUILD_BOX], { [`POST ${MOVE_URL}`]: { status: 500 } });
    await renderDialog();
    await waitForText(document.body, "Move to build-box");

    expect(checked()?.textContent).toContain("build-box");
    expect(radios()[1]?.textContent).toContain("macbook-proOffline");
    await waitForText(document.body, "App");
    await confirm();
    expect(moves()).toEqual([{ targetEnvironmentId: "env_1", targetProjectId: "p2" }]);
  });

  test("waits for a choice between several reachable machines", async () => {
    signedIn([BUILD_BOX, { ...BUILD_BOX, id: "env_3", name: "studio" }]);
    await renderDialog();
    await waitForText(document.body, "studio");

    expect(checked()).toBeUndefined();
    expect(moveButton()?.disabled).toBe(true);
    await pickRadio("studio");
    expect(checked()?.textContent).toContain("studio");
  });

  test("keeps the chosen machine when an offline one is clicked", async () => {
    signedIn([BUILD_BOX, OFFLINE_BOX]);
    await renderDialog();
    await waitForText(document.body, "build-box");

    await pickRadio("macbook-pro");
    expect(checked()?.textContent).toContain("build-box");
  });

  test("starts on this machine for a thread on the one linked machine", async () => {
    signedIn([BUILD_BOX]);
    await renderDialog({ thread: { environment: BUILD } });
    await waitForText(document.body, "Move to homeserver");

    expect(radios()).toHaveLength(1);
    expect(checked()?.textContent).toContain("homeserver");
  });

  test("offers an SSH host to a thread from this machine only", async () => {
    signedIn([OFFLINE_BOX, SSH_HOST.environment]);
    await renderDialog();
    await waitForText(document.body, "macbook-pro");
    expect(document.body.textContent).toContain("devbox");
  });

  test("hides SSH hosts from a thread that lives on another machine", async () => {
    signedIn([BUILD_BOX, OFFLINE_BOX, SSH_HOST.environment]);
    await renderDialog({ environmentId: "env_1" });
    await waitForText(document.body, "macbook-pro");
    expect(document.body.textContent).not.toContain("devbox");
  });
});

describe("choosing a folder", () => {
  test("checks a typed folder before it can be sent", async () => {
    signedIn([BUILD_BOX], { [`POST ${MOVE_URL}`]: { status: 500 } });
    await renderDialog();
    await waitForText(document.body, "App");
    await pickFolder("Other folder…");
    const input = document.querySelector<HTMLInputElement>(
      'input[aria-label="Folder on build-box"]',
    );
    if (input === null) throw new Error("The folder input did not open.");

    await typeInto(input, "repo");
    expect(document.body.textContent).toContain("Enter a full path");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(moveButton()?.disabled).toBe(true);

    await typeInto(input, "/srv/other");
    await confirm();
    expect(moves()).toEqual([{ targetEnvironmentId: "env_1", targetCwd: "/srv/other" }]);
  });

  test("asks for a project when none matches on the other machine", async () => {
    const project = {
      id: "p9",
      name: "Parser",
      path: "/srv/parser",
      isGitRepo: true,
      defaultBranch: "main",
      createdAt: HEALTH.timestamp,
      updatedAt: HEALTH.timestamp,
    };
    signedIn([BUILD_BOX], {
      "/api/environments/env_1/proxy/api/projects/resolve": { status: 404 },
      "/api/environments/env_1/proxy/api/workspace": {
        status: 200,
        body: { projects: [project], threads: [], providers: [], agents: [] },
      },
      [`POST ${MOVE_URL}`]: { status: 500 },
    });
    await renderDialog();
    await waitForText(document.body, "Choose a project");
    expect(moveButton()?.disabled).toBe(true);

    await pickFolder("Parser");
    await confirm();
    expect(moves()).toEqual([{ targetEnvironmentId: "env_1", targetProjectId: "p9" }]);
  });
});

describe("what the move leaves behind", () => {
  test("says running workers stay and uncommitted files don't travel, and still lets it go", async () => {
    signedIn([BUILD_BOX], {
      [`GET ${MOVE_URL}`]: {
        status: 200,
        body: { ...READY, activeWorkers: 1, uncommittedFiles: 2 },
      },
    });
    await renderDialog();
    await waitForText(document.body, "1 worker keeps running on homeserver");

    expect(notes()).toContain("2 uncommitted files stay on homeserver.");
    await waitForText(document.body, "App");
    expect(moveButton()?.disabled).toBe(false);
  });

  test("says when the other machine isn't signed in to a watched pull request's host", async () => {
    signedIn([BUILD_BOX], {
      [`GET ${MOVE_URL}`]: { status: 200, body: { ...READY, watchedForges: ["github"] } },
      "/api/environments/env_1/proxy/api/git/forges": { status: 200, body: [] },
    });
    await renderDialog();

    await waitForText(document.body, "wait until you sign in to GitHub on build-box.");
  });

  test("queues the move behind a running turn and closes", async () => {
    const thread = makeThread("t1", { title: "Agent", status: RUNNING });
    signedIn([BUILD_BOX], {
      [`POST ${MOVE_URL}`]: { status: 200, body: { kind: "queued", thread } },
    });
    const closes = await renderDialog({ thread: { status: RUNNING } });
    await waitForText(document.body, "Move after this turn");
    await waitForText(document.body, "App");
    await confirm();

    expect(moves()).toHaveLength(1);
    expect(closes).toEqual([false]);
  });

  test("continues without a machine that doesn't answer, and says so first", async () => {
    signedIn([BUILD_BOX], {
      [`GET ${MOVE_URL}`]: { status: 200, body: { kind: "unreachable", environment: BUILD } },
      [`POST ${MOVE_URL}`]: { status: 500 },
    });
    await renderDialog({ thread: { environment: BUILD } });
    await waitForText(document.body, "build-box is offline. This continues from the last move.");
    await waitForText(document.body, "App");
    await confirm();

    expect(moves()).toEqual([
      { targetEnvironmentId: null, targetCwd: "/repo/app", discardRemoteWork: true },
    ]);
  });
});

describe("moving", () => {
  test("locks the dialog while the move runs", async () => {
    signedIn([BUILD_BOX]);
    const closes = await renderDialog();
    await waitForText(document.body, "App");
    const stubbed = globalThis.fetch;
    const reply = Promise.withResolvers<Response>();
    globalThis.fetch = Object.assign(
      (input: RequestInfo | URL, init?: RequestInit) =>
        init?.method === "POST" && String(input) === MOVE_URL
          ? reply.promise
          : stubbed(input, init),
      { preconnect: stubbed.preconnect },
    );
    try {
      await confirm();
      await waitForText(document.body, "Moving…");

      expect(moveButton()?.disabled).toBe(true);
      expect(buttonByText(document.body, "Cancel")?.disabled).toBe(true);
      expect(closes).toEqual([]);
    } finally {
      await act(async () => reply.resolve(new Response("", { status: 500 })));
      globalThis.fetch = stubbed;
    }
  });

  test("a failure says where the agent still is and why, and offers another try", async () => {
    const reason = "Update Scuttle on build-box, then move again.";
    signedIn([BUILD_BOX], { [`POST ${MOVE_URL}`]: { status: 400, body: { error: reason } } });
    await renderDialog();
    await waitForText(document.body, "App");
    await confirm();
    await waitForText(document.body, "Try again");

    const alert = document.querySelector('[role="alert"]')?.textContent;
    expect(alert).toBe(`Still on homeserver. ${reason}`);
    await confirm();
    expect(moves()).toHaveLength(2);
  });
});

describe("without other machines", () => {
  test("offers to link one", async () => {
    signedIn([]);
    await renderDialog();
    await waitForText(document.body, "Link a machine");

    expect(document.querySelector('[role="radiogroup"]')).toBeNull();
    expect(moveButton()?.disabled).toBe(true);
  });

  test("asks to sign in when signed out of Scuttle Connect", async () => {
    setRoutes({ "/api/cloud/status": { status: 200, body: SIGNED_OUT } });
    await renderDialog();
    await waitForText(document.body, "Sign in to link a machine");
  });

  test("reports a failed machine list with a Retry button", async () => {
    setRoutes({
      "/api/cloud/status": { status: 200, body: SIGNED_IN },
      "/api/cloud/environments": { status: 500, body: { message: "Connect is down" } },
    });
    await renderDialog();
    await waitForText(document.body, "Retry");

    expect(document.querySelector('[role="alert"]')).not.toBeNull();
  });

  test("says it is looking while the list loads", async () => {
    const stubbed = globalThis.fetch;
    globalThis.fetch = Object.assign(() => new Promise<Response>(() => undefined), {
      preconnect: stubbed.preconnect,
    });
    try {
      await renderDialog();

      expect(document.body.textContent).toContain("Looking for machines…");
    } finally {
      globalThis.fetch = stubbed;
    }
  });
});
