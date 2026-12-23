import type { TunnelSnapshot } from "@scuttle/contracts";
import { OpenTunnelForm } from "./OpenTunnelForm.tsx";
import { ServiceSection } from "./ServiceSection.tsx";
import { TunnelRow } from "./TunnelRow.tsx";

export function TunnelsSection({ tunnels }: { readonly tunnels: ReadonlyArray<TunnelSnapshot> }) {
  return (
    <ServiceSection
      title="Tunnels"
      action={{ verb: "Open", label: "Open tunnel" }}
      emptyText="Expose a local port for testing"
      empty={tunnels.length === 0}
      renderForm={(close) => <OpenTunnelForm onDone={close} />}
    >
      {tunnels.map((tunnel) => (
        <TunnelRow key={tunnel.id} tunnel={tunnel} />
      ))}
    </ServiceSection>
  );
}
