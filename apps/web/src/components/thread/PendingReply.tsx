import { Shimmer } from "@/components/ui/Shimmer.tsx";

/** A bot's next text message on its way. */
export function TypingBubble({ following }: { readonly following: boolean }) {
  return (
    <div
      role="status"
      aria-label="Typing"
      data-typing-bubble=""
      data-following={following ? "" : undefined}
    >
      <span />
      <span />
      <span />
    </div>
  );
}

/** More of a thread's reply on its way, below the part already shown. */
export function WritingIndicator() {
  return (
    <div
      role="status"
      data-writing-indicator=""
      className="mt-4 text-label text-fg-muted transition-opacity duration-200 ease-out starting:opacity-0"
    >
      <Shimmer active>Writing…</Shimmer>
    </div>
  );
}
