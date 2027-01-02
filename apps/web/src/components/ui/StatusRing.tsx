import { useSoftwareRenderer } from "@/lib/renderMode.ts";
import { cn } from "@/lib/utils.ts";

export type RingStatus = "queued" | "working" | "needs-input" | "ready" | "failed" | "done";

export const RING_LABEL: Record<RingStatus, string> = {
  queued: "Queued",
  working: "Working",
  "needs-input": "Needs you",
  ready: "Ready",
  failed: "Failed",
  done: "Done",
};

export const RING_TONE: Record<RingStatus, string> = {
  queued: "text-fg-faint",
  working: "text-primary",
  "needs-input": "text-attention",
  ready: "text-success",
  failed: "text-danger",
  done: "text-fg-faint",
};

const RADIUS = 5.25;
const LENGTH = 2 * Math.PI * RADIUS;

/** The share of the ring that is lit. Shape carries the state too, so it reads without color. */
const RING_ARC: Record<RingStatus, number> = {
  queued: 0,
  working: 0.7,
  "needs-input": 1,
  ready: 1,
  failed: 1,
  done: 1,
};

function RingMark({ status }: { readonly status: RingStatus }) {
  switch (status) {
    case "needs-input":
      return <circle cx="7" cy="7" r="2.25" fill="currentColor" />;
    case "ready":
    case "done":
      return (
        <path
          d="m4.75 7.15 1.6 1.55 2.9-3.2"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      );
    case "failed":
      return (
        <path
          d="M7 4.6v2.9M7 9.35v.05"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      );
    default:
      return null;
  }
}

/** Turns while work is running, on the compositor. Every other status is a still mark. */
export function StatusRing({
  status,
  label = RING_LABEL[status],
  still = false,
  className,
}: {
  readonly status: RingStatus;
  /** Empty when the status is already written beside the ring. */
  readonly label?: string;
  /** For a ring that names a status instead of reporting one, such as a column heading. */
  readonly still?: boolean;
  readonly className?: string;
}) {
  const software = useSoftwareRenderer();
  const spins = status === "working" && !still && !software;

  return (
    <svg
      viewBox="0 0 14 14"
      data-status-ring={status}
      role={label === "" ? undefined : "img"}
      aria-label={label === "" ? undefined : label}
      aria-hidden={label === "" ? true : undefined}
      className={cn(
        "size-3.5 shrink-0",
        RING_TONE[status],
        spins && "animate-spinner motion-reduce:animate-none",
        className,
      )}
    >
      <circle
        cx="7"
        cy="7"
        r={RADIUS}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        opacity={status === "queued" ? 0.9 : 0.25}
        strokeDasharray={status === "queued" ? "1.65 1.65" : undefined}
      />
      {RING_ARC[status] > 0 && (
        <circle
          cx="7"
          cy="7"
          r={RADIUS}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeDasharray={`${RING_ARC[status] * LENGTH} ${LENGTH}`}
          transform="rotate(-90 7 7)"
        />
      )}
      <RingMark status={status} />
    </svg>
  );
}
