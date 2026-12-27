import { describeApiError } from "@scuttle/client-runtime";
import type { EnvironmentBinding } from "@scuttle/contracts";
import { useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { useFleet } from "@/lib/fleet.tsx";
import { getSshEnvironmentApi, refreshSshEnvironments } from "@/lib/sshEnvironments.ts";

/** Asks before connecting, because a conversation left open would keep waking its host. */
export function IdleHostConversation({ host }: { readonly host: EnvironmentBinding }) {
  const { refreshFleet } = useFleet();
  const [error, setError] = useState<string | null>(null);

  const connect = async () => {
    setError(null);
    try {
      await (await getSshEnvironmentApi()).reconnect(host.id);
      refreshSshEnvironments();
      refreshFleet();
    } catch (cause) {
      setError(describeApiError(cause, `Couldn’t connect to ${host.name}.`));
    }
  };

  return (
    <section className="flex flex-1 flex-col items-center justify-center gap-3 px-4 text-center">
      <p className="text-body text-fg-secondary">
        This conversation is on {host.name}, which isn’t connected.
      </p>
      <Button variant="primary" onClick={() => void connect()}>
        Connect
      </Button>
      {error !== null && (
        <p role="alert" className="text-meta break-words text-danger">
          {error}
        </p>
      )}
    </section>
  );
}
