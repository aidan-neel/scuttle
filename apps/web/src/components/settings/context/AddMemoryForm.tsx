import { describeApiError } from "@scuttle/client-runtime";
import type { Agent, AgentMemoryCategory, CreateMemoryInput } from "@scuttle/contracts";
import { useState } from "react";
import { MEMORY_CATEGORY_LABEL } from "@/components/agents/AgentMemoryPanel.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Picker, type PickerOption } from "@/components/ui/Picker.tsx";

const CATEGORIES: ReadonlyArray<AgentMemoryCategory> = [
  "fact",
  "decision",
  "convention",
  "context",
  "issue",
  "pr",
];

const CATEGORY_OPTIONS = CATEGORIES.map((value) => ({
  value,
  label: MEMORY_CATEGORY_LABEL[value],
}));

const FIELD_CLASS =
  "w-full rounded-control bg-fg/5 shadow-raised px-3 text-body text-fg caret-fg outline-none transition-colors duration-(--dur-hover) placeholder:text-fg-faint hover:bg-fg/7 focus:bg-fg/7";

export function AddMemoryForm({
  agentOptions,
  initialAgentId,
  onAdd,
  onClose,
}: {
  readonly agentOptions: ReadonlyArray<PickerOption<Agent["id"]>>;
  readonly initialAgentId: Agent["id"];
  readonly onAdd: (agentId: Agent["id"], input: CreateMemoryInput) => Promise<unknown>;
  readonly onClose: () => void;
}) {
  const [agentId, setAgentId] = useState(initialAgentId);
  const [category, setCategory] = useState<AgentMemoryCategory>("fact");
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = title.trim() !== "" && content.trim() !== "" && !saving;

  const add = async () => {
    if (!ready) return;
    setSaving(true);
    setError(null);
    try {
      await onAdd(agentId, {
        category,
        title: title.trim(),
        content: content.trim(),
        source: "user",
      });
      onClose();
    } catch (cause) {
      setError(describeApiError(cause, "Could not add the memory."));
      setSaving(false);
    }
  };

  return (
    <form
      aria-label="Add memory"
      className="flex flex-col gap-2 p-3"
      onSubmit={(event) => {
        event.preventDefault();
        void add();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || saving) return;
        event.stopPropagation();
        onClose();
      }}
    >
      <input
        type="text"
        aria-label="Memory title"
        autoFocus
        autoComplete="off"
        value={title}
        placeholder="Title"
        onChange={(event) => setTitle(event.target.value)}
        className={`${FIELD_CLASS} h-9`}
      />
      <textarea
        aria-label="Memory"
        rows={3}
        value={content}
        placeholder="What should be remembered?"
        onChange={(event) => setContent(event.target.value)}
        className={`${FIELD_CLASS} block field-sizing-content max-h-60 min-h-20 resize-none py-2`}
      />
      {error !== null && (
        <p role="alert" className="text-label text-pretty text-danger">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        {agentOptions.length > 1 && (
          <Picker
            label="Agent"
            variant="field"
            value={agentId}
            options={agentOptions}
            onValueChange={setAgentId}
          />
        )}
        <Picker
          label="Category"
          variant="field"
          value={category}
          options={CATEGORY_OPTIONS}
          onValueChange={setCategory}
        />
        <Button
          tabIndex={0}
          size="lg"
          variant="ghost"
          className="ml-auto"
          disabled={saving}
          onClick={onClose}
        >
          Cancel
        </Button>
        <Button tabIndex={0} type="submit" size="lg" variant="primary" disabled={!ready}>
          {saving && <DotSpinner variant="working" label="Adding" />}
          Add
        </Button>
      </div>
    </form>
  );
}
