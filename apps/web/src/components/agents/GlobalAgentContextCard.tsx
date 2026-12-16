import { describeApiError } from "@scuttle/client-runtime";
import { GLOBAL_AGENT_CONTEXT_MAX_CHARS, type Agent } from "@scuttle/contracts";
import { useId, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Switch } from "@/components/ui/Switch.tsx";
import { formatRelativeAge } from "@/lib/format.ts";
import { cn } from "@/lib/utils";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";

const HELPER_TEXT =
  "Share one context file across opted-in agents so a single agent can coordinate them.";

const updatedLabel = (updatedAt: string | null): string => {
  if (updatedAt === null) return "Never saved";
  const age = formatRelativeAge(updatedAt);
  return age === "now" ? "Updated now" : `Updated ${age} ago`;
};

export function GlobalAgentContextCard({ agent }: { readonly agent: Agent }) {
  const globalAgentContext = useWorkspaceSelector((state) => state.globalAgentContext);
  const { updateAgent, updateGlobalAgentContext } = useWorkspaceActions();
  const textareaId = useId();
  const [draft, setDraft] = useState<{
    readonly source: string;
    readonly value: string;
  } | null>(null);
  const [toggleBusy, setToggleBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const enabled = agent.useGlobalContext ?? false;
  const content = globalAgentContext.content;
  const value = draft === null || draft.source !== content ? content : draft.value;
  const dirty = value !== content;
  const overLimit = value.length > GLOBAL_AGENT_CONTEXT_MAX_CHARS;
  const counter = `${value.length.toLocaleString("en-US")} / ${GLOBAL_AGENT_CONTEXT_MAX_CHARS.toLocaleString("en-US")}`;

  const toggle = async (next: boolean) => {
    if (toggleBusy) return;
    setToggleBusy(true);
    setError(null);
    try {
      await updateAgent(agent.id, { useGlobalContext: next });
    } catch (cause) {
      setError(describeApiError(cause, "Could not update global context sharing."));
    } finally {
      setToggleBusy(false);
    }
  };

  const save = async () => {
    if (saving || !dirty || overLimit) return;
    setSaving(true);
    setError(null);
    try {
      await updateGlobalAgentContext({ content: value, mode: "replace" });
      setDraft(null);
    } catch (cause) {
      setError(describeApiError(cause, "Could not save the global context file."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section
      aria-label="Global Scuttle Context"
      className="relative flex flex-col gap-2.5 py-3 before:absolute before:top-0 before:right-1.5 before:left-0 before:h-px before:bg-dialog-line"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-label font-medium text-fg">Global Scuttle Context</p>
          <p className="mt-0.5 text-meta text-pretty text-fg-muted">{HELPER_TEXT}</p>
        </div>
        <Switch
          checked={enabled}
          disabled={toggleBusy}
          aria-label="Global Scuttle Context"
          onCheckedChange={(next) => void toggle(next)}
          className="mt-0.5"
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={textareaId} className="text-label text-fg-muted">
            Shared context file
          </label>
          <span
            title={globalAgentContext.updatedAt ?? undefined}
            className="text-meta text-fg-faint tabular-nums"
          >
            {updatedLabel(globalAgentContext.updatedAt)}
          </span>
        </div>
        <textarea
          id={textareaId}
          rows={6}
          value={value}
          maxLength={GLOBAL_AGENT_CONTEXT_MAX_CHARS}
          spellCheck={false}
          placeholder="Write shared Markdown context for opted-in agents…"
          onChange={(event) => setDraft({ source: content, value: event.target.value })}
          className="min-h-24 w-full resize-y rounded-control bg-chrome px-2.5 py-2 font-mono text-label leading-5 text-fg shadow-raised outline-none placeholder:text-fg-faint focus-visible:shadow-focus"
        />
        <div className="flex items-center justify-between gap-2">
          <span
            className={cn("text-meta tabular-nums", overLimit ? "text-danger" : "text-fg-faint")}
          >
            {counter}
          </span>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={saving || !dirty || overLimit}
            onClick={() => void save()}
          >
            {saving ? "Saving…" : "Save context"}
          </Button>
        </div>
      </div>

      {error !== null && (
        <p role="alert" className="text-meta text-pretty text-danger">
          {error}
        </p>
      )}
    </section>
  );
}
