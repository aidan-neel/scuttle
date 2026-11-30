import { Microphone as MicrophoneIcon, Stop as StopIcon } from "@mynaui/icons-react";
import type { SpeechSettingsPatch } from "@scuttle/contracts";
import { useEffect, useRef, useState } from "react";
import { SettingsVoiceNotice } from "@/components/speech/VoiceNotice.tsx";
import { VoiceLevelBars } from "@/components/speech/VoiceLevelBars.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Picker, type PickerOption } from "@/components/ui/Picker.tsx";
import { Switch } from "@/components/ui/Switch.tsx";
import { type MicMonitor, startMicMonitor, VoiceCaptureError } from "@/speech/browserPcmCapture.ts";
import { languageName } from "@/speech/modelFormat.ts";
import {
  captureIdOf,
  choiceFor,
  DEFAULT_MICROPHONE_ID,
  type MicrophoneInventory,
  type SelectedMicrophone,
  SYSTEM_DEFAULT,
} from "@/speech/microphoneModel.ts";
import { refreshMicrophones, saveMicrophone, useSelectedMicrophone } from "@/speech/microphones.ts";
import type { VoiceSnapshot } from "@/speech/voiceSnapshot.ts";
import { captureProblem, LEVEL_HISTORY, problem, type VoiceProblem } from "@/speech/voiceModel.ts";
import { SettingsGroup, SettingsRow } from "./primitives.tsx";

const MISSING = "missing";

const microphoneHint = (
  inventory: MicrophoneInventory,
  selected: SelectedMicrophone,
): string | undefined => {
  if (selected.kind === "missing") return "Not available. Using the system default.";
  if (inventory.access === "denied") return "Blocked in your browser or system settings.";
  if (inventory.access === "granted" && !inventory.connected) return "No microphone connected.";
  if (inventory.access === "prompt") return "Select Listen to allow access and list microphones.";
  return selected.kind === "default" ? (inventory.defaultLabel ?? undefined) : undefined;
};

type MicTest =
  | { readonly kind: "idle" }
  | { readonly kind: "active"; readonly levels: ReadonlyArray<number> }
  | { readonly kind: "error"; readonly problem: VoiceProblem };

function MicrophoneTest({ microphoneId }: { readonly microphoneId: string }) {
  const [test, setTest] = useState<MicTest>({ kind: "idle" });
  const monitor = useRef<MicMonitor | null>(null);
  const attempt = useRef(0);

  const release = () => {
    attempt.current += 1;
    monitor.current?.stop();
    monitor.current = null;
  };

  useEffect(
    () => () => {
      attempt.current += 1;
      monitor.current?.stop();
      monitor.current = null;
      setTest({ kind: "idle" });
    },
    [microphoneId],
  );

  const stop = () => {
    release();
    setTest({ kind: "idle" });
  };

  const start = async () => {
    release();
    const id = attempt.current;
    setTest({ kind: "active", levels: [] });
    try {
      const next = await startMicMonitor({
        microphoneId,
        onLevel: (level) =>
          setTest((current) =>
            current.kind === "active"
              ? { kind: "active", levels: [...current.levels.slice(-(LEVEL_HISTORY - 1)), level] }
              : current,
          ),
      });
      if (attempt.current !== id) {
        next.stop();
        return;
      }
      monitor.current = next;
      void refreshMicrophones();
    } catch (error) {
      if (attempt.current !== id) return;
      setTest({
        kind: "error",
        problem:
          error instanceof VoiceCaptureError
            ? captureProblem(error)
            : problem("Microphone failed", "Try again or pick another one."),
      });
    }
  };

  return (
    <div>
      <SettingsRow
        title="Test microphone"
        control={
          <div className="flex items-center gap-2.5">
            {test.kind === "active" && (
              <VoiceLevelBars levels={test.levels} className="text-fg-secondary" />
            )}
            {test.kind === "active" ? (
              <Button variant="secondary" size="sm" onClick={stop}>
                <Icon icon={StopIcon} />
                Stop
              </Button>
            ) : (
              <Button variant="secondary" size="sm" onClick={() => void start()}>
                <Icon icon={MicrophoneIcon} />
                Listen
              </Button>
            )}
          </div>
        }
      />
      {test.kind === "error" && <SettingsVoiceNotice problem={test.problem} onDismiss={stop} />}
    </div>
  );
}

export function VoiceMicrophoneGroup({
  snapshot,
  patch,
}: {
  readonly snapshot: VoiceSnapshot;
  readonly patch: (patch: SpeechSettingsPatch) => void;
}) {
  const { settings, status } = snapshot;
  const { inventory, selected } = useSelectedMicrophone(settings.microphoneId);
  const microphoneId = captureIdOf(selected);
  const micOptions: ReadonlyArray<PickerOption<string>> = [
    { value: DEFAULT_MICROPHONE_ID, label: SYSTEM_DEFAULT },
    ...inventory.devices.map((device) => ({ value: device.id, label: device.label })),
    ...(selected.kind === "missing" ? [{ value: MISSING, label: selected.label }] : []),
    ...(selected.kind === "device" && choiceFor(selected.id, inventory) === null
      ? [{ value: selected.id, label: selected.label }]
      : []),
  ];
  const supported = status?.supported === true ? status : null;
  const languageOptions: ReadonlyArray<PickerOption<string>> = supported
    ? [
        ...(supported.supportsLanguageDetection || supported.languages.length !== 1
          ? [{ value: "auto", label: languageName("auto") }]
          : []),
        ...supported.languages.map((code) => ({ value: code, label: languageName(code) })),
      ]
    : [];
  const streamingAvailable =
    supported !== null && (supported.supportsStreaming || supported.supportsBufferedStreaming);

  return (
    <SettingsGroup title="Microphone and recognition">
      <SettingsRow
        title="Microphone"
        description={microphoneHint(inventory, selected)}
        control={
          <Picker
            label="Microphone"
            value={selected.kind === "missing" ? MISSING : microphoneId}
            options={micOptions}
            onValueChange={(next) => {
              const choice = choiceFor(next, inventory);
              if (choice !== null) saveMicrophone(choice);
            }}
            className="max-w-full"
          />
        }
      />
      <MicrophoneTest microphoneId={microphoneId} />
      {languageOptions.length > 0 && (
        <SettingsRow
          title="Language"
          control={
            <Picker
              label="Language"
              value={
                languageOptions.some((option) => option.value === settings.language)
                  ? settings.language
                  : languageOptions[0]!.value
              }
              options={languageOptions}
              onValueChange={(language) => patch({ language })}
            />
          }
        />
      )}
      {supported?.supportsTranslation && (
        <SettingsRow
          title="Translate to English"
          control={
            <Switch
              checked={settings.translateToEnglish}
              aria-label="Translate to English"
              onCheckedChange={(translateToEnglish) => patch({ translateToEnglish })}
            />
          }
        />
      )}
      <SettingsRow
        title="Silence filtering"
        control={
          <Switch
            checked={settings.silenceFiltering}
            aria-label="Silence filtering"
            onCheckedChange={(silenceFiltering) => patch({ silenceFiltering })}
          />
        }
      />
      <SettingsRow
        title="Remove filler words"
        control={
          <Switch
            checked={settings.removeFillerWords}
            aria-label="Remove filler words"
            onCheckedChange={(removeFillerWords) => patch({ removeFillerWords })}
          />
        }
      />
      <SettingsRow
        title="Live preview"
        description={streamingAvailable ? undefined : "Unavailable for this model."}
        control={
          <Switch
            checked={streamingAvailable && settings.streamingEnabled}
            disabled={!streamingAvailable}
            aria-label="Live preview"
            onCheckedChange={(streamingEnabled) => patch({ streamingEnabled })}
          />
        }
      />
    </SettingsGroup>
  );
}
