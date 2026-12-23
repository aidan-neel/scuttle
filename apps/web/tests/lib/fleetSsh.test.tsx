import { test } from "bun:test";
import { connectionLabel, FleetProvider, useFleet } from "../../src/lib/fleet.tsx";
import { createWorkspaceController } from "../../src/lib/workspaceController.ts";
import {
  renderComponent,
  setRoutes,
  SIGNED_OUT,
  SSH_HOST,
  useCloudSettingsHarness,
  waitForText,
} from "../support/cloudSettingsHarness.tsx";

useCloudSettingsHarness();

const fleetOf = (connection: unknown) => ({
  "/api/cloud/status": { status: 200, body: SIGNED_OUT },
  "/api/environments": {
    status: 200,
    body: {
      selfEnvironmentId: null,
      environments: [{ environment: SSH_HOST.environment, isSelf: false, connection }],
    },
  },
});

function Machines() {
  const { machines } = useFleet();
  return (
    <p>
      machines:
      {machines.map((entry) => `${entry.environment.name} ${connectionLabel(entry)}`)}
    </p>
  );
}

test("lists SSH hosts when signed out and follows one that is connecting", async () => {
  setRoutes(fleetOf({ kind: "connecting" }));
  const local = createWorkspaceController({ kind: "local" });
  const host = await renderComponent(
    () => (
      <FleetProvider local={local}>
        <Machines />
      </FleetProvider>
    ),
    "devbox Connecting",
  );

  setRoutes(fleetOf({ kind: "connected", route: "ssh", rttMs: 4 }));
  await Bun.sleep(2_100);
  await waitForText(host, "devbox SSH");
});
