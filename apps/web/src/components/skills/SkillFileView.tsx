import type { ScuttleSkill, ScuttleSkillDetail } from "@scuttle/contracts";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { MarkdownView } from "@/components/thread/MarkdownView.tsx";
import { easeOut } from "@/lib/motion.ts";
import { isSoftwareRenderer } from "@/lib/renderMode.ts";

export type SkillDetailState =
  | { readonly kind: "idle" }
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly detail: ScuttleSkillDetail }
  | { readonly kind: "error"; readonly message: string };

const SWAP_IN = { duration: 0.2, ease: easeOut } as const;
const SWAP_OUT = { duration: 0.12, ease: easeOut } as const;
const SLIDE_PX = 6;

function SkillPreview({ state }: { readonly state: SkillDetailState }) {
  switch (state.kind) {
    case "idle":
      return null;
    case "loading":
      return <p className="text-label text-fg-muted">Loading skill…</p>;
    case "error":
      return <p className="text-label text-danger">{state.message}</p>;
    case "ready":
      return (
        <div className="response-prose text-label text-fg-secondary">
          <MarkdownView content={state.detail.content} />
        </div>
      );
  }
}

/** Both views fill the same box, so swapping them never moves the drawer around them. */
export function SkillFileView({
  skill,
  detailState,
  editing,
  draft,
  saving,
  onDraftChange,
}: {
  readonly skill: ScuttleSkill;
  readonly detailState: SkillDetailState;
  readonly editing: boolean;
  readonly draft: string;
  readonly saving: boolean;
  readonly onDraftChange: (draft: string) => void;
}) {
  const still = useReducedMotion() === true || isSoftwareRenderer();
  const slide = (offset: number) => ({
    initial: still ? { opacity: 0 } : { opacity: 0, y: offset },
    animate: { opacity: 1, y: 0, transition: SWAP_IN },
    exit: { opacity: 0, ...(still ? {} : { y: offset }), transition: SWAP_OUT },
  });

  return (
    <div className="relative mt-3 min-h-64 flex-1 overflow-hidden">
      <AnimatePresence initial={false}>
        {editing ? (
          <motion.div
            key="editor"
            {...slide(SLIDE_PX)}
            className="absolute inset-0 flex flex-col gap-2"
          >
            {skill.source !== "personal" && (
              <p className="shrink-0 text-meta text-fg-muted">
                {skill.source === "external"
                  ? "Saving makes your own copy, which Git updates no longer change."
                  : "Saving creates a personal override in your Skills Hub."}
              </p>
            )}
            <textarea
              autoFocus
              value={draft}
              disabled={saving}
              onChange={(event) => onDraftChange(event.target.value)}
              aria-label={`Edit ${skill.id}`}
              className="scrollbar-none min-h-0 w-full flex-1 resize-none rounded-[0.625rem] bg-fg/[0.045] p-3 font-mono text-label leading-relaxed text-fg ring-edge-strong outline-none ring-inset focus-visible:ring-1"
            />
          </motion.div>
        ) : (
          <motion.div
            key="preview"
            {...slide(-SLIDE_PX)}
            className="scrollbar-none absolute inset-0 overflow-y-auto"
          >
            <SkillPreview state={detailState} />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
