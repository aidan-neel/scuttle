import { expect, test } from "bun:test";
import { EnvironmentId } from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import { RemoteThreadNotice } from "../../../src/components/environment/RemoteThreadNotice.tsx";
import { FleetProvider } from "../../../src/lib/fleet.tsx";
import { createWorkspaceController } from "../../../src/lib/workspaceController.ts";
import {
  BUILD_BOX,
  renderComponent,
  setRoutes,
  SIGNED_IN,
  useCloudSettingsHarness,
} from "../../support/cloudSettingsHarness.tsx";
import { makeThread } from "../../support/workspaceFixtures.ts";

useCloudSettingsHarness();

const environment = { id: EnvironmentId.make("env_b"), name: "B" };
const pointer = makeThread("local", { environment, remoteThreadId: ThreadId.make("t1") });

const renderNotice = async (status: "online" | "offline", text: string, thread = pointer) => {
  setRoutes({
    "/api/cloud/status": { status: 200, body: SIGNED_IN },
    "/api/environments": {
      status: 200,
      body: {
        selfEnvironmentId: null,
        environments: [
          {
            environment: { ...BUILD_BOX, ...environment, status },
            isSelf: false,
            connection: { kind: "idle" },
          },
        ],
      },
    },
  });
  const local = createWorkspaceController({ kind: "local" });
  return renderComponent(
    () => (
      <FleetProvider local={local}>
        <RemoteThreadNotice subject={{ kind: "thread", thread }} />
      </FleetProvider>
    ),
    text,
  );
};

test("a live pointer opens on B or moves back", async () => {
  const host = await renderNotice("online", "Open on B");
  expect(host.textContent).toContain("Move back to This machine");
});

test("offline recovery explains the saved state before offering to discard remote work", async () => {
  const host = await renderNotice("offline", "Move back without latest work");
  expect(host.textContent).toContain("Offline");
  expect(host.textContent).not.toContain("Open on B");
});

test("a legacy binding can finish the interrupted move", async () => {
  const host = await renderNotice(
    "online",
    "Finish moving to B",
    makeThread("legacy", { environment }),
  );
  expect(host.textContent).toContain("Move back to This machine");
});
