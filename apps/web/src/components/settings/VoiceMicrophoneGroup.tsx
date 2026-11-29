import { Microphone as MicrophoneIcon, Stop as StopIcon } from "@mynaui/icons-react";
import type { SpeechSettingsPatch } from "@scuttle/contracts";
import { useEffect, useRef, useState } from "react";
import { VoiceLevelBars } from "@/components/speech/VoiceLevelBars.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Picker, type PickerOption } from "@/components/ui/Picker.tsx";
import { Switch } from "@/components/ui/Switch.tsx";
import { listMicrophones, type MicMonitor, startMicMonitor } from "@/speech/browserPcmCapture.ts";
import { languageName } from "@/speech/modelFormat.ts";
import type { VoiceSnapshot } from "@/speech/voiceController.ts";
import { LEVEL_HISTORY } from "@/speech/voiceModel.ts";
import { SettingsGroup, SettingsRow } from "./primitives.tsx";

type MicTest =
  | { readonly kind: "idle" }
  | { readonly kind: "active"; readonly levels: ReadonlyArray<number> }
  | { readonly kind: "error"; readonly message: string };

function useMicrophones(): ReadonlyArray<MediaDeviceInfo> {
  const [devices, setDevices] = useState<ReadonlyArray<MediaDeviceInfo>>([]);
  useEffect(() => {
    let cancelled = false;
    const load = () =>
      void listMicrophones().then((next) => {
        if (!cancelled) setDevices(next);
      });
    load();
    navigator.mediaDevices?.addEventListener?.("devicechange", load);
    return () => {
      cancelled = true;
      navigator.mediaDevices?.removeEventListener?.("devicechange", load);
    };
  }, []);
  return devices;
}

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
    } catch (error) {
      if (attempt.current !== id) return;
      setTest({
        kind: "error",
        message: error instanceof Error ? error.message : "Microphone failed.",
      });
    }
  };

  return (
    <SettingsRow
      title="Test microphone"
      description={test.kind === "error" ? test.message : undefined}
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
  const devices = useMicrophones();
  const connected: ReadonlyArray<PickerOption<string>> = [
    { value: "default", label: "System default" },
    ...devices
      .filter((device) => device.deviceId !== "default")
      .map((device, index) => ({
        value: device.deviceId,
        label: device.label || `Microphone ${index + 1}`,
      })),
  ];
  const micOptions = connected.some((option) => option.value === settings.microphoneId)
    ? connected
    : [...connected, { value: settings.microphoneId, label: "Saved microphone (not connected)" }];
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
        control={
          <Picker
            label="Microphone"
            value={settings.microphoneId}
            options={micOptions}
            onValueChange={(microphoneId) => patch({ microphoneId })}
          />
        }
      />
      <MicrophoneTest microphoneId={settings.microphoneId} />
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
