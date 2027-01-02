import type { DevServerSnapshot } from "@scuttle/contracts";
import { useLayoutEffect, useRef } from "react";
import { type LogLoad, useDevServerLogs } from "./useDevServerLogs.ts";

const PIN_SLACK_PX = 24;

/** Keeps one height from loading to full, so the row it opens in grows once. */
export function DevServerLogView({ server }: { readonly server: DevServerSnapshot }) {
  const load = useDevServerLogs(server);
  const scroller = useRef<HTMLPreElement>(null);
  const pinnedToEnd = useRef(true);

  useLayoutEffect(() => {
    const element = scroller.current;
    if (element !== null && pinnedToEnd.current) element.scrollTop = element.scrollHeight;
  }, [load]);

  const trackPin = () => {
    const element = scroller.current;
    if (element === null) return;
    const toEnd = element.scrollHeight - element.scrollTop - element.clientHeight;
    pinnedToEnd.current = toEnd <= PIN_SLACK_PX;
  };

  return (
    <pre
      ref={scroller}
      onScroll={trackPin}
      tabIndex={0}
      aria-label={`${server.name} logs`}
      className="mt-1.5 mr-1.5 h-28 overflow-auto overscroll-contain rounded-control bg-fg/5 shadow-raised px-2.5 py-2 font-mono text-[0.6875rem] leading-[1.05rem] break-all whitespace-pre-wrap text-fg-secondary outline-none focus-visible:shadow-focus"
    >
      <LogBody load={load} />
    </pre>
  );
}

function LogBody({ load }: { readonly load: LogLoad }) {
  if (load.kind === "loading") return <span className="text-fg-faint">Loading logs…</span>;
  if (load.kind === "error") return <span className="text-danger">{load.message}</span>;

  const { lines, truncated } = load.logs;
  if (lines.length === 0) return <span className="text-fg-faint">No output yet</span>;

  return (
    <>
      {truncated && <span className="block text-fg-faint">Earlier output trimmed</span>}
      {lines.map((line, index) => (
        <span
          key={`${line.at}:${index}`}
          className={line.stream === "stderr" ? "block text-fg-muted" : "block"}
        >
          {line.text}
        </span>
      ))}
    </>
  );
}
