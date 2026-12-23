import type { DevServerSnapshot } from "@scuttle/contracts";
import { DevServerRow } from "./DevServerRow.tsx";
import type { DevServerScope } from "./devServerState.ts";
import { ServiceSection } from "./ServiceSection.tsx";
import { StartDevServerForm } from "./StartDevServerForm.tsx";

export function DevServersSection({
  servers,
  scope,
}: {
  readonly servers: ReadonlyArray<DevServerSnapshot>;
  readonly scope: DevServerScope;
}) {
  return (
    <ServiceSection
      title="Dev servers"
      action={{ verb: "Start", label: "Start dev server" }}
      emptyText="Run a local command to preview or share it"
      empty={servers.length === 0}
      renderForm={(close) => <StartDevServerForm scope={scope} onDone={close} />}
    >
      {servers.map((server) => (
        <DevServerRow key={server.id} server={server} />
      ))}
    </ServiceSection>
  );
}
