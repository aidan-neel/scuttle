import { Check as CheckIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import { GLOBAL_AGENT_CONTEXT_MAX_CHARS } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { formatRelativeAge } from "@/lib/format.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import { SettingsGroup } from "../primitives.tsx";

const SAVED_CONFIRM_MS = 1800;
const COUNTER_MAX = GLOBAL_AGENT_CONTEXT_MAX_CHARS.toLocaleString("en-US");

type SavePhase = "idle" | "saving" | "saved";

const updatedLabel = (updatedAt: string | null): string => {
  if (updatedAt === null) return "Never saved";
  const age = formatRelativeAge(updatedAt);
  return age === "now" ? "Updated now" : `Updated ${age} ago`;
};

export function SharedContextGroup() {
  const { content, updatedAt } = useWorkspaceSelector((state) => state.globalAgentContext);
  const { updateGlobalAgentContext } = useWorkspaceActions();
  const [draft, setDraft] = useState<{
    readonly source: string;
    readonly value: string;
  } | null>(null);
  const [phase, setPhase] = useState<SavePhase>("idle");
  const [error, setError] = useState<string | null>(null);

  const value = draft === null || draft.source !== content ? content : draft.value;
  const dirty = value !== content;

  useEffect(() => {
    if (phase !== "saved") return;
    const timer = window.setTimeout(() => setPhase("idle"), SAVED_CONFIRM_MS);
    return () => window.clearTimeout(timer);
  }, [phase]);

  const save = async () => {
    if (phase === "saving" || !dirty) return;
    setPhase("saving");
    setError(null);
    try {
      await updateGlobalAgentContext({ content: value, mode: "replace" });
      setDraft(null);
      setPhase("saved");
    } catch (cause) {
      setError(describeApiError(cause, "Could not save the shared context."));
      setPhase("idle");
    }
  };

  return (
    <SettingsGroup
      title="Global Scuttle Context"
      description="Shared Markdown included in every agent’s turns by default."
      className="py-0 transition-colors duration-(--dur-hover) focus-within:bg-[color-mix(in_oklab,var(--color-fg)_3%,var(--color-panel))]"
    >
      <textarea
        aria-label="Shared context"
        rows={8}
        value={value}
        maxLength={GLOBAL_AGENT_CONTEXT_MAX_CHARS}
        spellCheck={false}
        placeholder="What should every agent know?"
        onChange={(event) => {
          setDraft({ source: content, value: event.target.value });
          if (phase === "saved") setPhase("idle");
        }}
        onKeyDown={(event) => {
          if (event.key !== "s" || !(event.ctrlKey || event.metaKey)) return;
          event.preventDefault();
          void save();
        }}
        className="block field-sizing-content max-h-[28rem] min-h-44 w-full resize-none bg-transparent px-4 pt-3.5 pb-2 text-body text-fg outline-none placeholder:text-fg-faint"
      />

      {error !== null && (
        <p role="alert" className="px-4 pb-1 text-label text-pretty text-danger">
          {error}
        </p>
      )}

      <div className="flex min-h-12 items-center gap-3 py-2 pr-2.5 pl-4 text-label text-fg-muted">
        <span title={updatedAt ?? undefined}>
          {dirty ? "Unsaved changes" : updatedLabel(updatedAt)}
        </span>
        <span className="ml-auto tabular-nums">
          {value.length.toLocaleString("en-US")} / {COUNTER_MAX}
        </span>
        {dirty && phase !== "saving" && (
          <Button variant="ghost" onClick={() => setDraft(null)}>
            Discard
          </Button>
        )}
        <SaveButton phase={phase} dirty={dirty} onSave={() => void save()} />
      </div>
    </SettingsGroup>
  );
}

function SaveButton({
  phase,
  dirty,
  onSave,
}: {
  readonly phase: SavePhase;
  readonly dirty: boolean;
  readonly onSave: () => void;
}) {
  if (phase === "saved" && !dirty) {
    return (
      <span
        role="status"
        className="inline-flex h-7 items-center gap-1.5 px-[0.5625rem] text-button font-medium text-success"
      >
        <Icon icon={CheckIcon} className="size-[0.9375rem] motion-safe:animate-check-pop" />
        Saved
      </span>
    );
  }

  return (
    <Button
      variant={dirty ? "primary" : "quiet"}
      disabled={!dirty || phase === "saving"}
      onClick={onSave}
    >
      {phase === "saving" && <DotSpinner variant="working" label="Saving" />}
      {phase === "saving" ? "Saving…" : "Save context"}
    </Button>
  );
}
