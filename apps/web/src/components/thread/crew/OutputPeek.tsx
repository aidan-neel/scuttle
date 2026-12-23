import type { LiveOutput, ThreadLive } from "@scuttle/contracts";

export const liveOutputOf = (live: ThreadLive | undefined): LiveOutput | undefined =>
  live?.activity.kind === "tool" ? live.activity.output : undefined;

export function OutputPeek({ output }: { readonly output: LiveOutput }) {
  return (
    <div
      role="log"
      aria-label="Latest output"
      className="font-mono text-[0.78125rem] leading-5 text-fg-secondary"
    >
      {output.tail.map((line, index) => (
        // Keyed by slot so new output updates text in place: remounted lines make WebKit clamp
        // the transcript's scroll offset, which drops a pinned view off the end.
        <p key={index} className="truncate whitespace-pre">
          {line}
        </p>
      ))}
    </div>
  );
}
