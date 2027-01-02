import { describeApiError } from "@scuttle/client-runtime";
import { Microphone as MicrophoneIcon, Stop as StopIcon } from "@mynaui/icons-react";
import { useEffect, useRef, useState } from "react";
import { SettingsVoiceNotice } from "@/components/speech/VoiceNotice.tsx";
import { VoiceLevelBars } from "@/components/speech/VoiceLevelBars.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import {
  type PcmClipRecorder,
  recordPcmClip,
  VoiceCaptureError,
} from "@/speech/browserPcmCapture.ts";
import { captureIdOf, microphoneName } from "@/speech/microphoneModel.ts";
import { useSelectedMicrophone } from "@/speech/microphones.ts";
import { getSpeechApi } from "@/speech/speechClient.ts";
import type { VoiceSnapshot } from "@/speech/voiceSnapshot.ts";
import {
  buildTranscriptionOptions,
  captureProblem,
  LEVEL_HISTORY,
  noSpeechProblem,
  problem,
  speechHints,
  type VoiceProblem,
} from "@/speech/voiceModel.ts";
import { SettingsRow } from "./primitives.tsx";

const TEST_MS = 20_000;

type ModelTest =
  | { readonly kind: "idle" }
  | { readonly kind: "recording"; readonly levels: ReadonlyArray<number> }
  | { readonly kind: "transcribing" }
  | { readonly kind: "done"; readonly text: string }
  | { readonly kind: "failed"; readonly problem: VoiceProblem };

export function VoiceModelTester({
  snapshot,
  name,
}: {
  readonly snapshot: VoiceSnapshot;
  readonly name: string | undefined;
}) {
  const [test, setTest] = useState<ModelTest>({ kind: "idle" });
  const recorder = useRef<PcmClipRecorder | null>(null);
  const skills = useWorkspaceSelector((state) => state.skills);
  const { status } = snapshot;
  const { selected } = useSelectedMicrophone(snapshot.settings.microphoneId);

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
      const heard = text.trim().length > 0;
      setTest(
        heard
          ? { kind: "done", text }
          : { kind: "failed", problem: noSpeechProblem(microphoneName(selected)) },
      );
    } catch (error) {
      const detail = describeApiError(error, "Try again.");
      setTest({ kind: "failed", problem: problem("Transcription failed", detail) });
    }
  };

  const start = async () => {
    setTest({ kind: "recording", levels: [] });
    try {
      recorder.current = await recordPcmClip({
        microphoneId: captureIdOf(selected),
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
      setTest({
        kind: "failed",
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
        title={name ?? status.model}
        control={
          <div className="flex items-center gap-2.5">
            {test.kind === "recording" && (
              <VoiceLevelBars levels={test.levels} className="text-danger" />
            )}
            {test.kind === "transcribing" && <DotSpinner variant="loading" label="Transcribing" />}
            {test.kind === "recording" ? (
              <Button
                variant="secondary"
                className="h-8 rounded-control bg-fg/7 px-3 text-label shadow-none"
                size="sm"
                onClick={() => void finish()}
              >
                <Icon icon={StopIcon} />
                Stop
              </Button>
            ) : (
              <Button
                variant="secondary"
                className="h-8 rounded-control bg-fg/7 px-3 text-label shadow-none"
                size="sm"
                disabled={test.kind === "transcribing"}
                onClick={() => void start()}
              >
                <Icon icon={MicrophoneIcon} />
                {test.kind === "failed" ? "Try again" : "Record"}
              </Button>
            )}
          </div>
        }
      />
      {test.kind === "failed" && (
        <SettingsVoiceNotice problem={test.problem} onDismiss={() => setTest({ kind: "idle" })} />
      )}
      {test.kind === "done" && (
        <p role="status" className="mx-4 mb-3 rounded-row bg-fg/[0.04] px-3 py-2 text-body text-fg">
          {test.text}
        </p>
      )}
    </div>
  );
}
