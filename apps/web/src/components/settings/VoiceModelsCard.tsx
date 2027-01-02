import { ChevronDown, Link as LinkIcon } from "@mynaui/icons-react";
import type { SpeechModelInfo } from "@scuttle/contracts";
import { recommendSpeechModels } from "@scuttle/shared/speech";
import { useState } from "react";
import { Skeleton } from "skullet/react";
import { Button } from "@/components/ui/Button.tsx";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Picker, type PickerOption } from "@/components/ui/Picker.tsx";
import { ScrollFadeArea } from "@/components/ui/ScrollFadeArea.tsx";
import { languageName } from "@/speech/modelFormat.ts";
import { isBusyModel, preferredLanguages, useSpeechModels } from "@/speech/useSpeechModels.ts";
import type { VoiceController } from "@/speech/voiceController.ts";
import type { VoiceSnapshot } from "@/speech/voiceSnapshot.ts";
import { SearchField, SettingsGroup, SettingsRow, TextField } from "./primitives.tsx";
import { VoiceModelRow } from "./VoiceModelRow.tsx";
import { MicrophoneTest } from "./VoiceMicrophoneGroup.tsx";
import { useSelectedMicrophone } from "@/speech/microphones.ts";
import { captureIdOf, microphoneName } from "@/speech/microphoneModel.ts";
import { VoiceModelTester } from "./VoiceModelTester.tsx";

const ALL = "all";

const matchesQuery = (model: SpeechModelInfo, query: string): boolean => {
  const q = query.trim().toLowerCase();
  return (
    q.length === 0 || `${model.name} ${model.description} ${model.id}`.toLowerCase().includes(q)
  );
};

export function VoiceModelsCard({
  controller,
  snapshot,
}: {
  readonly controller: VoiceController;
  readonly snapshot: VoiceSnapshot;
}) {
  const models = useSpeechModels(controller);
  const [query, setQuery] = useState("");
  const [language, setLanguage] = useState(ALL);
  const [linkPath, setLinkPath] = useState("");
  const [removing, setRemoving] = useState<SpeechModelInfo | null>(null);
  const { status, settings } = snapshot;

  const { selected } = useSelectedMicrophone(settings.microphoneId);
  const [expanded, setExpanded] = useState(false);
  const languages = [...new Set(models.models.flatMap((model) => model.languages))].toSorted();
  const languageOptions: ReadonlyArray<PickerOption<string>> = [
    { value: ALL, label: "All languages" },
    ...languages.map((code) => ({ value: code, label: languageName(code) })),
  ];
  const wanted =
    language !== ALL
      ? [language]
      : settings.language !== "auto"
        ? [settings.language]
        : preferredLanguages().slice(0, 1);
  const roles = recommendSpeechModels(
    models.models,
    wanted,
    status?.supported ? status.benchmarkTier : undefined,
  );
  const visible = models.models
    .filter(
      (model) =>
        (language === ALL || model.languages.includes(language)) && matchesQuery(model, query),
    )
    .toSorted(
      (a, b) =>
        Number(b.active) - Number(a.active) ||
        Number(roles.has(b.id)) - Number(roles.has(a.id)) ||
        Number(b.state !== "downloadable") - Number(a.state !== "downloadable"),
    );

  const active = models.models.find((model) => model.active);
  const recommended =
    models.models.find(
      (model) => model.state === "downloadable" && roles.get(model.id) === "recommended",
    ) ?? models.models.find((model) => model.state === "downloadable");
  const actions = {
    download: (id: string) => void models.download(id),
    cancel: (id: string) => void models.cancel(id),
    select: (id: string) => void models.select(id),
    remove: (id: string) => setRemoving(models.models.find((entry) => entry.id === id) ?? null),
  };
  const link = async () => {
    if (await models.link(linkPath.trim())) setLinkPath("");
  };

  return (
    <>
      <SettingsGroup
        title="Recognition"
        className="divide-y divide-edge border border-edge py-0"
        action={
          <Button
            variant="ghost"
            size="icon"
            aria-label="All models"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            <Icon icon={ChevronDown} className={expanded ? "rotate-180" : ""} />
          </Button>
        }
      >
        <VoiceModelTester snapshot={snapshot} name={active?.name} />
        {!expanded && recommended && (
          <VoiceModelRow model={recommended} role={undefined} actions={actions} />
        )}
        {!expanded &&
          models.models
            .filter(isBusyModel)
            .map((model) => (
              <VoiceModelRow key={model.id} model={model} role={undefined} actions={actions} />
            ))}
        <MicrophoneTest microphoneId={captureIdOf(selected)} name={microphoneName(selected)} />
        {expanded && (
          <div className="flex items-center gap-2 px-3 py-2.5">
            <div className="min-w-0 flex-1">
              <SearchField value={query} onChange={setQuery} placeholder="Search models" />
            </div>
            <Picker
              label="Language filter"
              variant="ghost"
              value={language}
              options={languageOptions}
              onValueChange={setLanguage}
            />
          </div>
        )}
        {models.state.kind === "error" ? (
          <div className="flex items-center justify-between gap-3 px-4 py-3">
            <p className="text-label text-danger">{models.state.message}</p>
            <Button variant="secondary" size="sm" onClick={models.reload}>
              Retry
            </Button>
          </div>
        ) : (
          (expanded || models.state.kind === "loading") && (
            <Skeleton
              loading={models.state.kind === "loading"}
              id="voice-models"
              label="Loading voice models"
            >
              {models.state.kind === "loading" ? (
                <div aria-hidden>
                  {[
                    { name: "Whisper Small", size: "244 MB", desc: "Balanced speed and accuracy" },
                    {
                      name: "Whisper Large v3 Turbo",
                      size: "809 MB",
                      desc: "Highest local accuracy",
                    },
                  ].map((sample) => (
                    <div
                      key={sample.name}
                      className="flex items-center justify-between gap-3 px-4 py-3"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="text-body font-medium text-fg">{sample.name}</span>
                          <span className="font-mono text-meta text-fg-muted">{sample.size}</span>
                        </div>
                        <p className="text-label text-fg-muted">{sample.desc}</p>
                      </div>
                      <span skullet-block="" className="h-6 w-20 shrink-0 rounded-chip" />
                    </div>
                  ))}
                </div>
              ) : visible.length === 0 ? (
                <p className="px-4 py-3 text-label text-fg-muted">No models match.</p>
              ) : (
                <ScrollFadeArea maxHeightClassName="max-h-[24rem]">
                  {visible.map((model) => (
                    <VoiceModelRow
                      key={model.id}
                      model={model}
                      role={roles.get(model.id)}
                      actions={actions}
                    />
                  ))}
                </ScrollFadeArea>
              )}
            </Skeleton>
          )
        )}
        {models.actionError !== null && (
          <p role="alert" className="px-4 py-2.5 text-label text-danger">
            {models.actionError}
          </p>
        )}
        {expanded && status?.supported === true && status.supportsModelLinking && (
          <SettingsRow
            title="Link a model on disk"
            control={
              <div className="flex items-center gap-1.5">
                <TextField
                  label="Model path"
                  placeholder="/path/to/model"
                  value={linkPath}
                  onChange={setLinkPath}
                  onEnter={() => void link()}
                />
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={linkPath.trim().length === 0}
                  onClick={() => void link()}
                >
                  <Icon icon={LinkIcon} />
                  Link
                </Button>
              </div>
            }
          />
        )}
      </SettingsGroup>
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
        title={`Remove ${removing?.name ?? "model"}?`}
        description={
          removing?.linkedFrom
            ? "Scuttle forgets the link. The file on disk stays where it is."
            : "Deletes the downloaded files. You can download the model again later."
        }
        confirmLabel="Remove"
        tone="danger"
        onConfirm={async () => {
          if (removing !== null) await models.remove(removing.id);
          setRemoving(null);
        }}
      />
    </>
  );
}
