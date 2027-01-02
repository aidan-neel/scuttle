import { Book as BookIcon } from "@mynaui/icons-react";
import {
  GLOBAL_AGENT_CONTEXT_MAX_CHARS,
  MODEL_INSTRUCTIONS_MAX_CHARS,
  type ModelInstructions,
} from "@scuttle/contracts";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { FeedbackLine } from "@/components/git/fields.tsx";
import { BrandLogo } from "@/components/ui/BrandLogo.tsx";
import { Button, buttonClass } from "@/components/ui/Button.tsx";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Switch } from "@/components/ui/Switch.tsx";
import { formatUpdatedAt } from "@/lib/format.ts";
import { useModelInstructions } from "@/lib/modelInstructions.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import {
  editedDraft,
  type InstructionDocumentId,
  type InstructionDraft,
  type InstructionDrafts,
  MODEL_PROFILES,
  type ModelProfile,
} from "./documents.ts";
import { InstructionsEditor } from "./InstructionsEditor.tsx";
import { InstructionsNav } from "./InstructionsNav.tsx";

interface InstructionsPaneProps {
  /** Kept by the page, so leaving this view does not lose an edit. */
  readonly drafts: InstructionDrafts;
  readonly onDraftsChange: (drafts: InstructionDrafts) => void;
  /** Runs after agents start getting different text, so synced harness files can follow. */
  readonly onInstructionsChanged: () => void;
}

export function InstructionsPane({
  drafts,
  onDraftsChange,
  onInstructionsChanged,
}: InstructionsPaneProps) {
  const [selected, setSelected] = useState<InstructionDocumentId>("standards");
  const models = useModelInstructions();
  const profiles = models.view.kind === "ready" ? models.view.profiles : [];
  const meta = MODEL_PROFILES.find(({ provider }) => provider === selected);
  const profile = profiles.find(({ provider }) => provider === selected);

  const setDraft = (draft: InstructionDraft | null) => {
    const { [selected]: _previous, ...others } = drafts;
    onDraftsChange(draft === null ? others : { ...others, [selected]: draft });
  };
  const draft = drafts[selected] ?? null;

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden max-md:flex-col">
      <InstructionsNav
        selected={selected}
        profiles={profiles}
        drafts={drafts}
        onSelect={setSelected}
      />
      <div className="flex min-h-0 min-w-0 flex-1 p-2 md:pl-0">
        {selected === "standards" ? (
          <StandardsEditor draft={draft} onDraftChange={setDraft} onSaved={onInstructionsChanged} />
        ) : meta !== undefined && profile !== undefined ? (
          <ModelEditor
            key={selected}
            meta={meta}
            profile={profile}
            draft={draft}
            onDraftChange={setDraft}
            onSave={async (content) => {
              await models.update(meta.provider, { content });
              onInstructionsChanged();
            }}
            onEnabledChange={async (enabled) => {
              await models.update(meta.provider, { enabled });
              onInstructionsChanged();
            }}
            onReset={async () => {
              await models.reset(meta.provider);
              onInstructionsChanged();
            }}
          />
        ) : (
          <div className="flex-1 rounded-canvas bg-panel shadow-raised p-5">
            {models.view.kind === "error" ? (
              <FeedbackLine feedback={{ tone: "error", text: models.view.message }} />
            ) : (
              <p className="text-label text-fg-muted">Loading instructions…</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function StandardsEditor({
  draft,
  onDraftChange,
  onSaved,
}: {
  readonly draft: InstructionDraft | null;
  readonly onDraftChange: (draft: InstructionDraft | null) => void;
  readonly onSaved: () => void;
}) {
  const { content, updatedAt } = useWorkspaceSelector((state) => state.globalAgentContext);
  const { updateGlobalAgentContext } = useWorkspaceActions();

  return (
    <InstructionsEditor
      title="Standards"
      mark={<Icon icon={BookIcon} className="size-[1.125rem] shrink-0 text-fg-muted" />}
      placeholder="What should every agent know?"
      maxLength={GLOBAL_AGENT_CONTEXT_MAX_CHARS}
      content={content}
      savedLabel={updatedAt === null ? "Never saved" : formatUpdatedAt(updatedAt)}
      draft={draft}
      onDraftChange={onDraftChange}
      onSave={async (next) => {
        await updateGlobalAgentContext({ content: next, mode: "replace" });
        onSaved();
      }}
      control={
        <Link
          tabIndex={0}
          to="/settings/$section"
          params={{ section: "context" }}
          className={buttonClass("ghost", "md")}
        >
          Choose bots
        </Link>
      }
    />
  );
}

function ModelEditor({
  meta,
  profile,
  draft,
  onDraftChange,
  onSave,
  onEnabledChange,
  onReset,
}: {
  readonly meta: ModelProfile;
  readonly profile: ModelInstructions;
  readonly draft: InstructionDraft | null;
  readonly onDraftChange: (draft: InstructionDraft | null) => void;
  readonly onSave: (content: string) => Promise<void>;
  readonly onEnabledChange: (enabled: boolean) => Promise<void>;
  readonly onReset: () => Promise<void>;
}) {
  const [resetting, setResetting] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [toggleFailed, setToggleFailed] = useState(false);
  const value = draft?.value ?? profile.content;

  const toggle = async (enabled: boolean) => {
    setToggling(true);
    setToggleFailed(false);
    try {
      await onEnabledChange(enabled);
    } catch {
      setToggleFailed(true);
    } finally {
      setToggling(false);
    }
  };

  const starterAction =
    value.trim().length === 0 ? (
      <Button
        variant="ghost"
        onClick={() => onDraftChange(editedDraft(draft, profile.content, profile.starter))}
      >
        Load starter
      </Button>
    ) : profile.customized ? (
      <Button variant="ghost" onClick={() => setResetting(true)}>
        Reset to default
      </Button>
    ) : undefined;

  return (
    <>
      <InstructionsEditor
        title={meta.name}
        mark={<BrandLogo brand={meta.provider} className="size-[1.125rem]" />}
        placeholder={`What should ${meta.name} know?`}
        maxLength={MODEL_INSTRUCTIONS_MAX_CHARS}
        content={profile.content}
        savedLabel={
          profile.customized && profile.updatedAt !== null
            ? formatUpdatedAt(profile.updatedAt)
            : "Starter"
        }
        draft={draft}
        onDraftChange={onDraftChange}
        onSave={onSave}
        control={
          <div className="flex items-center gap-2.5">
            {toggleFailed && (
              <span role="alert" className="text-label text-danger">
                Could not save
              </span>
            )}
            <Switch
              checked={profile.enabled}
              disabled={toggling}
              aria-label={`Use ${meta.name} instructions`}
              onCheckedChange={(enabled) => void toggle(enabled)}
            />
          </div>
        }
        action={starterAction}
      />
      <ConfirmDialog
        open={resetting}
        onOpenChange={setResetting}
        title={`Reset ${meta.name} instructions?`}
        description="Scuttle’s starter replaces your text."
        confirmLabel="Reset"
        onConfirm={async () => {
          await onReset();
          onDraftChange(null);
        }}
      />
    </>
  );
}
