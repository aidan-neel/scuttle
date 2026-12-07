import {
  ArrowUpDown as ArrowUpDownIcon,
  DangerTriangle as DangerTriangleIcon,
  Globe as GlobeIcon,
  Hand as HandIcon,
  Keyboard as KeyboardIcon,
  Monitor as MonitorIcon,
  MousePointerClick as MousePointerClickIcon,
  Sun as SunIcon,
} from "@mynaui/icons-react";
import { useLayoutEffect, useRef } from "react";
import { Icon, type UiIcon } from "@/components/ui/Icon.tsx";
import { formatElapsedSeconds } from "@/lib/format.ts";
import { cn } from "@/lib/utils.ts";
import { type BrowserActivity, type BrowserEvent, describeEvent } from "./browserActivity.ts";

const EVENT_ICON: Record<BrowserEvent["kind"], UiIcon> = {
  opened: GlobeIcon,
  navigated: GlobeIcon,
  loaded: GlobeIcon,
  viewport: MonitorIcon,
  appearance: SunIcon,
  errors: DangerTriangleIcon,
  click: MousePointerClickIcon,
  type: KeyboardIcon,
  press: KeyboardIcon,
  scroll: ArrowUpDownIcon,
  "take-over": HandIcon,
  "hand-back": HandIcon,
};

const CLOCK = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

const clockOf = (iso: string) => {
  const ts = Date.parse(iso);
  return Number.isFinite(ts) ? CLOCK.format(ts) : "";
};

const NEAR_END_PX = 24;

const summarize = (entries: ReadonlyArray<BrowserActivity>) => {
  const first = entries[0];
  const last = entries.at(-1);
  const count = `${entries.length} ${entries.length === 1 ? "action" : "actions"}`;
  if (first === undefined || last === undefined || first === last) return count;
  return `${count} · ${formatElapsedSeconds(Date.parse(last.at) - Date.parse(first.at))}`;
};

function ActivityRow({ entry }: { readonly entry: BrowserActivity }) {
  const { verb, subject, detail } = describeEvent(entry.event);
  const alarm = entry.event.kind === "errors";

  return (
    <li className="flex min-w-0 items-center gap-2.5 py-1 text-label">
      <time
        dateTime={entry.at}
        className="w-15 shrink-0 font-mono text-meta text-fg-faint tabular-nums"
      >
        {clockOf(entry.at)}
      </time>
      <Icon
        icon={EVENT_ICON[entry.event.kind]}
        className={cn("size-3.5 shrink-0", alarm ? "text-danger" : "text-fg-muted")}
      />
      <span className="min-w-0 flex-1 truncate">
        <span className="text-fg-secondary">{verb}</span>
        {subject !== null && (
          <span className={cn("ml-1.5 font-mono text-meta", alarm ? "text-danger" : "text-fg")}>
            {subject}
          </span>
        )}
      </span>
      {detail !== null && (
        <span className="max-w-[40%] shrink-0 truncate font-mono text-meta text-fg-faint">
          {detail}
        </span>
      )}
    </li>
  );
}

export function BrowserActivityLog({
  entries,
}: {
  readonly entries: ReadonlyArray<BrowserActivity>;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const lastId = entries.at(-1)?.id;

  useLayoutEffect(() => {
    const list = listRef.current;
    if (list === null || lastId === undefined || !pinned.current) return;
    list.scrollTop = list.scrollHeight;
  }, [lastId]);

  return (
    <section
      aria-label="Browser activity"
      className="flex max-h-[30%] min-h-24 shrink-0 flex-col px-3 pb-2"
    >
      <header className="flex h-8 shrink-0 items-center justify-between gap-2">
        <h2 className="text-label font-medium text-fg-secondary">Browser activity</h2>
        {entries.length > 0 && (
          <span className="text-meta text-fg-muted tabular-nums">{summarize(entries)}</span>
        )}
      </header>
      <div
        ref={listRef}
        onScroll={(event) => {
          const list = event.currentTarget;
          pinned.current = list.scrollHeight - list.scrollTop - list.clientHeight < NEAR_END_PX;
        }}
        className="min-h-0 flex-1 overflow-y-auto"
      >
        {entries.length === 0 ? (
          <p className="py-1 text-label text-fg-muted">
            Navigation, clicks, and console errors show up here.
          </p>
        ) : (
          <ol aria-live="polite" aria-relevant="additions" className="flex flex-col">
            {entries.map((entry) => (
              <ActivityRow key={entry.id} entry={entry} />
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}
