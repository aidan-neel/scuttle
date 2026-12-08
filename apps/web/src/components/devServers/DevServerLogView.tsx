import { describeApiError } from "@scuttle/client-runtime";
import type { DevServerLogs, DevServerSnapshot } from "@scuttle/contracts";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { getDevServerApi } from "./devServerClient.ts";
import { isLive } from "./devServerState.ts";

const LOG_POLL_MS = 1_500;
const LOG_TAIL = 200;
const PIN_SLACK_PX = 24;

type LogLoad =
  | { readonly kind: "loading" }
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "ready"; readonly logs: DevServerLogs };

export function DevServerLogView({ server }: { readonly server: DevServerSnapshot }) {
  const [load, setLoad] = useState<LogLoad>({ kind: "loading" });
  const scrollRef = useRef<HTMLPreElement | null>(null);
  const pinned = useRef(true);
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

  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (element !== null && pinned.current) element.scrollTop = element.scrollHeight;
  }, [load]);

  const onScroll = () => {
    const element = scrollRef.current;
    if (element === null) return;
    pinned.current =
      element.scrollHeight - element.scrollTop - element.clientHeight <= PIN_SLACK_PX;
  };

  return (
    <pre
      ref={scrollRef}
      onScroll={onScroll}
      tabIndex={0}
      aria-label={`${server.name} logs`}
      className="mt-1.5 max-h-48 overflow-auto overscroll-contain rounded-chip bg-fg/5 px-2 py-1.5 font-mono text-[0.6875rem] leading-[1.05rem] whitespace-pre-wrap break-all text-fg-secondary outline-none focus-visible:shadow-focus"
    >
      <LogBody load={load} />
    </pre>
  );
}

function LogBody({ load }: { readonly load: LogLoad }) {
  if (load.kind === "loading") return <span className="text-fg-faint">Loading logs…</span>;
  if (load.kind === "error") return <span className="text-danger">{load.message}</span>;

  const { lines, truncated } = load.logs;
  if (lines.length === 0) return <span className="text-fg-faint">No output yet.</span>;

  return (
    <>
      {truncated && <span className="block text-fg-faint">Earlier output trimmed.</span>}
      {lines.map((line, index) => (
        <span
          key={`${line.at}:${index}`}
          className={cn("block", line.stream === "stderr" && "text-fg-muted")}
        >
          {line.text}
        </span>
      ))}
    </>
  );
}
