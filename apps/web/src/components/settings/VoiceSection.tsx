import { ChevronRight } from "@mynaui/icons-react";
import { Icon } from "@/components/ui/Icon.tsx";
import { describeApiError } from "@scuttle/client-runtime";
import type {
  SpeechAcceleration,
  SpeechModelUnloadTimeout,
  SpeechSettingsPatch,
} from "@scuttle/contracts";
import { useEffect, useState } from "react";
import type { PickerOption } from "@/components/ui/Picker.tsx";
import { useVoice } from "@/speech/VoiceContext.tsx";
import type { VoiceSnapshot } from "@/speech/voiceSnapshot.ts";
import { PickerRow, SettingsGroup, SettingsRow } from "./primitives.tsx";
import { VoiceDictionaryCard } from "./VoiceDictionaryCard.tsx";
import { VoiceMicrophoneGroup } from "./VoiceMicrophoneGroup.tsx";
import { VoiceModelsCard } from "./VoiceModelsCard.tsx";
import { VoiceShortcutGroup } from "./VoiceShortcutGroup.tsx";

const UNLOAD_OPTIONS: ReadonlyArray<PickerOption<SpeechModelUnloadTimeout>> = [
  { value: "never", label: "Never" },
  { value: "immediately", label: "Right after use" },
  { value: "min_2", label: "After 2 minutes" },
  { value: "min_5", label: "After 5 minutes" },
  { value: "min_10", label: "After 10 minutes" },
  { value: "min_15", label: "After 15 minutes" },
  { value: "hour_1", label: "After 1 hour" },
];

function AdvancedGroup({
  snapshot,
  patch,
}: {
  readonly snapshot: VoiceSnapshot;
  readonly patch: (patch: SpeechSettingsPatch) => void;
}) {
  const { settings, status } = snapshot;
  const gpus = status?.supported ? status.gpuDevices : [];
  const accelerationOptions: ReadonlyArray<PickerOption<SpeechAcceleration>> = [
    { value: "auto", label: "Automatic" },
    { value: "cpu", label: "CPU only" },
    ...gpus.map((gpu) => ({ value: `gpu:${gpu.id}` as const, label: gpu.name })),
  ];
  return (
    <SettingsGroup>
      <PickerRow
        title="Hardware acceleration"
        value={settings.acceleration}
        options={accelerationOptions}
        onValueChange={(acceleration) => patch({ acceleration })}
      />
      <PickerRow
        title="Unload model when idle"
        value={settings.modelUnloadTimeout}
        options={UNLOAD_OPTIONS}
        onValueChange={(modelUnloadTimeout) => patch({ modelUnloadTimeout })}
      />
    </SettingsGroup>
  );
}

export function VoiceSection() {
  const voice = useVoice();
  const voiceController = voice?.controller ?? null;
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (voiceController !== null) void voiceController.refresh().catch(() => undefined);
  }, [voiceController]);
  if (voice === null) return null;
  const { controller, snapshot } = voice;
  const { status } = snapshot;

  const patch = (next: SpeechSettingsPatch) => {
    setError(null);
    void controller
      .updateSettings(next)
      .catch((cause: unknown) =>
        setError(describeApiError(cause, "Could not save voice settings.")),
      );
  };

  if (status !== null && !status.supported) {
    return (
      <SettingsGroup>
        <SettingsRow title="Dictation is unavailable" description={status.reason} />
      </SettingsGroup>
    );
  }

  return (
    <>
      {error !== null && (
        <p role="alert" className="px-0.5 text-label text-danger">
          {error}
        </p>
      )}
      <VoiceModelsCard controller={controller} snapshot={snapshot} />
      <VoiceDictionaryCard controller={controller} snapshot={snapshot} />
      <details className="group border-t border-edge">
        <summary className="flex cursor-pointer list-none items-center justify-between py-5 text-body font-medium text-fg">
          Advanced
          <Icon icon={ChevronRight} className="size-4 text-fg-muted group-open:rotate-90" />
        </summary>
        <div className="space-y-6">
          <VoiceMicrophoneGroup snapshot={snapshot} patch={patch} />
          <VoiceShortcutGroup snapshot={snapshot} patch={patch} />
          <AdvancedGroup snapshot={snapshot} patch={patch} />
        </div>
      </details>
    </>
  );
}
