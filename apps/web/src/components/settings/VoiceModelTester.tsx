import { describeApiError } from "@scuttle/client-runtime";
import { Microphone as MicrophoneIcon, Stop as StopIcon } from "@mynaui/icons-react";
import { useEffect, useRef, useState } from "react";
import { VoiceLevelBars } from "@/components/speech/VoiceLevelBars.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { type PcmClipRecorder, recordPcmClip } from "@/speech/browserPcmCapture.ts";
import { getSpeechApi } from "@/speech/speechClient.ts";
import type { VoiceSnapshot } from "@/speech/voiceController.ts";
import { buildTranscriptionOptions, LEVEL_HISTORY, speechHints } from "@/speech/voiceModel.ts";
import { SettingsRow } from "./primitives.tsx";

const TEST_MS = 20_000;

type ModelTest =
  | { readonly kind: "idle" }
  | { readonly kind: "recording"; readonly levels: ReadonlyArray<number> }
  | { readonly kind: "transcribing" }
  | { readonly kind: "done"; readonly text: string }
  | { readonly kind: "error"; readonly message: string };

export function VoiceModelTester({ snapshot }: { readonly snapshot: VoiceSnapshot }) {
  const [test, setTest] = useState<ModelTest>({ kind: "idle" });
  const recorder = useRef<PcmClipRecorder | null>(null);
  const skills = useWorkspaceSelector((state) => state.skills);
  const { status } = snapshot;

  useEffect(() => () => recorder.current?.cancel(), []);

  if (status?.supported !== true || status.state === "missing-model") return null;

  const finish = async () => {
    const active = recorder.current;
    recorder.current = null;
    if (active === null) return;
    setTest({ kind: "transcribing" });
    try {
      const pcm = await active.stop();
      const options = buildTranscriptionOptions({
        settings: snapshot.settings,
        status,
        projectWords: snapshot.projectWords,
        hints: speechHints(skills, null),
      });
      const { text } = await (await getSpeechApi()).transcribe(pcm, options);
      setTest({ kind: "done", text });
    } catch (error) {
      setTest({ kind: "error", message: describeApiError(error, "Transcription failed.") });
    }
  };

  const start = async () => {
    setTest({ kind: "recording", levels: [] });
    try {
      recorder.current = await recordPcmClip({
        microphoneId: snapshot.settings.microphoneId,
        maxDurationMs: TEST_MS,
        onLevel: (level) =>
          setTest((current) =>
            current.kind === "recording"
              ? {
                  kind: "recording",
                  levels: [...current.levels.slice(-(LEVEL_HISTORY - 1)), level],
                }
              : current,
          ),
        onLimit: () => void finish(),
      });
    } catch (error) {
      setTest({ kind: "error", message: describeApiError(error, "Microphone failed.") });
    }
  };

  return (
    <>
      <SettingsRow
        title="Test model"
        description={status.model}
        control={
          <div className="flex items-center gap-2.5">
            {test.kind === "recording" && (
              <VoiceLevelBars levels={test.levels} className="text-danger" />
            )}
            {test.kind === "transcribing" && <DotSpinner variant="loading" label="Transcribing" />}
            {test.kind === "recording" ? (
              <Button variant="secondary" size="sm" onClick={() => void finish()}>
                <Icon icon={StopIcon} />
                Stop
              </Button>
            ) : (
              <Button
                variant="secondary"
                size="sm"
                disabled={test.kind === "transcribing"}
                onClick={() => void start()}
              >
                <Icon icon={MicrophoneIcon} />
                Record
              </Button>
            )}
          </div>
        }
      />
      {(test.kind === "done" || test.kind === "error") && (
        <div className="px-4 pb-3">
          <p
            className={
              test.kind === "error"
                ? "text-label text-danger"
                : "rounded-row bg-fg/[0.04] px-3 py-2 text-body text-fg shadow-[inset_0_0_0_1px_var(--color-edge)]"
            }
          >
            {test.kind === "error" ? test.message : test.text || "No speech detected."}
          </p>
        </div>
      )}
    </>
  );
}
