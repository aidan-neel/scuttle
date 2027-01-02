import { Menu } from "@base-ui/react/menu";
import { MENU_ITEM_CLASS, MENU_ITEM_DANGER_CLASS, MenuPopup } from "@/components/ui/Menu.tsx";
import {
  ArrowRight,
  Dots,
  Pencil as PencilIcon,
  Plus as PlusIcon,
  Trash as TrashIcon,
} from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { SpeechCustomWords } from "@scuttle/contracts";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import {
  DialogAlert,
  DialogCloseButton,
  DialogFooter,
  DialogShell,
  DialogTitle,
} from "@/components/ui/DialogShell.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Picker, type PickerOption } from "@/components/ui/Picker.tsx";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import type { VoiceController } from "@/speech/voiceController.ts";
import type { VoiceSnapshot } from "@/speech/voiceSnapshot.ts";
import {
  applyAliasPreview,
  formatAliases,
  upsertEntry,
  validateDictionary,
} from "@/speech/voiceDictionary.ts";
import { SettingsGroup } from "./primitives.tsx";

type Scope = "personal" | "project";
type Draft = { readonly index: number | null; readonly term: string; readonly aliases: string };

const EMPTY_DRAFT: Draft = { index: null, term: "", aliases: "" };

const FIELD_CLASS =
  "h-8 w-full rounded-control bg-chrome px-2.5 text-label text-fg shadow-raised outline-none placeholder:text-fg-faint focus:shadow-focus";

function TermDialog({
  open,
  draft,
  error,
  saving,
  onChange,
  onSave,
  onOpenChange,
  onExitComplete,
}: {
  readonly open: boolean;
  readonly draft: Draft;
  readonly error: string | null;
  readonly saving: boolean;
  readonly onChange: (draft: Draft) => void;
  readonly onSave: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly onExitComplete: () => void;
}) {
  const termRef = useRef<HTMLInputElement>(null);
  const adding = draft.index === null;
  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      onExitComplete={onExitComplete}
      initialFocus={termRef}
      className="top-[18vh] w-[min(25.625rem,calc(100vw-2rem))]"
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          onSave();
        }}
      >
        <DialogTitle className="px-5 pt-5">{adding ? "Add term" : "Edit term"}</DialogTitle>
        <DialogCloseButton />
        <div className="flex flex-col gap-3 px-5 pt-4 pb-5">
          <label className="flex flex-col gap-1.5">
            <span className="text-label text-fg-muted">Term</span>
            <input
              ref={termRef}
              value={draft.term}
              onChange={(event) => onChange({ ...draft, term: event.target.value })}
              placeholder="Scuttle"
              spellCheck={false}
              autoComplete="off"
              className={FIELD_CLASS}
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-label text-fg-muted">Aliases</span>
            <input
              value={draft.aliases}
              onChange={(event) => onChange({ ...draft, aliases: event.target.value })}
              placeholder="skuttle, scuddle"
              spellCheck={false}
              autoComplete="off"
              className={FIELD_CLASS}
            />
          </label>
        </div>
        <DialogFooter>
          <div className="min-w-0 flex-1">{error !== null && <DialogAlert message={error} />}</div>
          <Button
            type="button"
            variant="ghost"
            size="dialog"
            disabled={saving}
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            size="dialog"
            disabled={saving || draft.term.trim().length === 0}
            className="px-3.5"
          >
            {adding ? "Add" : "Save"}
          </Button>
        </DialogFooter>
      </form>
    </DialogShell>
  );
}

export function VoiceDictionaryCard({
  controller,
  snapshot,
}: {
  readonly controller: VoiceController;
  readonly snapshot: VoiceSnapshot;
}) {
  const projectName = useWorkspaceSelector(
    (state) => state.projects.find((project) => project.id === snapshot.projectId)?.name ?? null,
  );
  const [scope, setScope] = useState<Scope>("personal");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sample, setSample] = useState("");
  const activeScope: Scope =
    scope === "project" && snapshot.projectId !== null ? "project" : "personal";
  const entries = activeScope === "project" ? snapshot.projectWords : snapshot.settings.customWords;
  const scopeOptions: ReadonlyArray<PickerOption<Scope>> = [
    { value: "personal", label: "Personal" },
    ...(snapshot.projectId !== null
      ? [{ value: "project" as const, label: projectName ?? "This project" }]
      : []),
  ];

  const persist = async (next: SpeechCustomWords): Promise<string | null> => {
    const invalid = validateDictionary(next);
    if (invalid !== null) return invalid;
    try {
      if (activeScope === "project") await controller.saveProjectWords(next);
      else await controller.updateSettings({ customWords: next });
      return null;
    } catch (cause) {
      return describeApiError(cause, "Could not save the dictionary.");
    }
  };

  const remove = async (index: number) => {
    setError(await persist(entries.filter((_, at) => at !== index)));
  };

  const openDialog = (next: Draft) => {
    setDraft(next);
    setDialogError(null);
    setDialogOpen(true);
  };

  const commitDraft = async () => {
    if (saving || draft.term.trim().length === 0) return;
    setSaving(true);
    const failure = await persist(upsertEntry(entries, draft.index, draft));
    setSaving(false);
    setDialogError(failure);
    if (failure === null) setDialogOpen(false);
  };

  const preview = applyAliasPreview(sample, [
    ...snapshot.projectWords,
    ...snapshot.settings.customWords,
  ]);

  return (
    <>
      <SettingsGroup
        title="Dictionary"
        className="divide-y divide-edge border border-edge py-0"
        action={
          <div className="flex items-center gap-2">
            {scopeOptions.length > 1 && (
              <Picker
                label="Dictionary"
                variant="ghost"
                className="max-w-36"
                value={activeScope}
                options={scopeOptions}
                onValueChange={(next) => {
                  setScope(next);
                  setError(null);
                }}
              />
            )}
            <Button variant="secondary" size="lg" onClick={() => openDialog(EMPTY_DRAFT)}>
              <Icon icon={PlusIcon} />
              Add term
            </Button>
          </div>
        }
      >
        {entries.map((entry, index) => (
          <div
            key={entry.term}
            className="grid min-h-12 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto] items-center gap-4 px-4"
          >
            <span className="truncate text-body text-fg-muted" title={formatAliases(entry.aliases)}>
              {formatAliases(entry.aliases) || entry.term}
            </span>
            <Icon icon={ArrowRight} className="size-4 text-fg-muted" />
            <span className="truncate text-body font-medium text-fg" title={entry.term}>
              {entry.term}
            </span>
            <Menu.Root>
              <Menu.Trigger
                render={
                  <Button variant="ghost" size="icon" aria-label={`Actions for ${entry.term}`} />
                }
              >
                <Icon icon={Dots} />
              </Menu.Trigger>
              <MenuPopup label="Term actions" align="end">
                <Menu.Item
                  className={MENU_ITEM_CLASS}
                  onClick={() =>
                    openDialog({ index, term: entry.term, aliases: formatAliases(entry.aliases) })
                  }
                >
                  <Icon icon={PencilIcon} />
                  Edit
                </Menu.Item>
                <Menu.Item className={MENU_ITEM_DANGER_CLASS} onClick={() => void remove(index)}>
                  <Icon icon={TrashIcon} />
                  Remove
                </Menu.Item>
              </MenuPopup>
            </Menu.Root>
          </div>
        ))}
        {error && (
          <p role="alert" className="px-4 py-2 text-label text-danger">
            {error}
          </p>
        )}
        <div className="flex items-center gap-3 px-4 py-2 text-body">
          <input
            aria-label="Test a phrase"
            placeholder="Test a phrase"
            value={sample}
            onChange={(e) => setSample(e.target.value)}
            className="h-8 min-w-0 flex-1 rounded-control bg-transparent text-fg outline-none placeholder:text-fg-muted focus-visible:shadow-focus"
          />
          {sample.trim() && (
            <>
              <Icon icon={ArrowRight} className="size-4 text-fg-muted" />
              <output className="min-w-0 flex-1 break-words text-right">{preview}</output>
            </>
          )}
        </div>
      </SettingsGroup>
      <TermDialog
        open={dialogOpen}
        draft={draft}
        error={dialogError}
        saving={saving}
        onChange={setDraft}
        onSave={() => void commitDraft()}
        onOpenChange={(open) => {
          if (!saving) setDialogOpen(open);
        }}
        onExitComplete={() => {
          setDraft(EMPTY_DRAFT);
          setDialogError(null);
        }}
      />
    </>
  );
}
