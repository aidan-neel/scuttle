import { describeApiError } from "@scuttle/client-runtime";
import type { DevServerLogs, DevServerSnapshot } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { getDevServerApi } from "./devServerClient.ts";
import { isLive } from "./devServerState.ts";

const LOG_POLL_MS = 1_500;
const LOG_TAIL = 200;

export type LogLoad =
  | { readonly kind: "loading" }
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "ready"; readonly logs: DevServerLogs };

/** The server's latest output, read again on an interval for as long as it runs. */
export function useDevServerLogs(server: DevServerSnapshot): LogLoad {
  const [load, setLoad] = useState<LogLoad>({ kind: "loading" });
  const live = isLive(server);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const poll = async () => {
      try {
        const api = await getDevServerApi();
        const logs = await api.getDevServerLogs(server.id, { tail: LOG_TAIL });
        if (active) setLoad({ kind: "ready", logs });
      } catch (cause) {
        if (active) {
          setLoad({ kind: "error", message: describeApiError(cause, "Couldn’t read the logs.") });
        }
      }
      if (active && live) timer = setTimeout(() => void poll(), LOG_POLL_MS);
    };
    void poll();

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [server.id, live]);

  return load;
}
