import { Microphone as MicrophoneIcon } from "@mynaui/icons-react";
import { Link } from "@tanstack/react-router";
import { buttonClass } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { NEW_THREAD_LOCATION } from "@/lib/workspaceTabRestore.ts";
import { useMicrophoneInventory } from "@/speech/microphones.ts";
import { useVoice } from "@/speech/VoiceContext.tsx";
import type { VoiceController } from "@/speech/voiceController.ts";
import type { VoiceSnapshot } from "@/speech/voiceSnapshot.ts";
import { voiceAnnouncement } from "@/speech/voiceAnnouncement.ts";
import { draftPlace } from "@/speech/voiceDraft.ts";
import { isActivePhase } from "@/speech/voiceModel.ts";
import { VoiceInputPill } from "./VoiceInputPill.tsx";
import { VoiceProblemNotice } from "./VoiceNotice.tsx";

function DraftLink({ draftId }: { readonly draftId: string }) {
  const place = draftPlace(draftId);
  const className = buttonClass("ghost", "sm", "mr-1 shrink-0");
  if (place === null) return null;
  switch (place.kind) {
    case "home":
      return (
        <Link {...NEW_THREAD_LOCATION} tabIndex={0} className={className}>
          Open draft
        </Link>
      );
    case "thread":
      return (
        <Link
          to="/threads/$threadId"
          params={{ threadId: place.threadId }}
          tabIndex={0}
          className={className}
        >
          Open draft
        </Link>
      );
    case "agent":
      return (
        <Link
          to="/bots/$agentId"
          params={{ agentId: place.agentId }}
          tabIndex={0}
          className={className}
        >
          Open draft
        </Link>
      );
  }
}

function IndicatorBody({
  controller,
  snapshot: { phase, notice },
}: {
  readonly controller: VoiceController;
  readonly snapshot: VoiceSnapshot;
}) {
  if (phase.kind === "error") {
    return (
      <VoiceProblemNotice
        controller={controller}
        problem={{ ...phase.problem, retry: false }}
        className="min-w-0 flex-1 py-1.5 pr-3"
      />
    );
  }
  return (
    <>
      <Icon icon={MicrophoneIcon} className="size-3.5 shrink-0 text-fg-muted" />
      {isActivePhase(phase) ? (
        <VoiceInputPill
          controller={controller}
          phase={phase}
          className="min-h-8 flex-1 pr-2 pl-2.5"
        />
      ) : (
        <>
          <span className="min-h-8 min-w-0 flex-1 py-2 pr-3 pl-2.5 text-label text-pretty text-fg-secondary">
            {notice?.message}
          </span>
          {notice?.draftId != null && <DraftLink draftId={notice.draftId} />}
        </>
      )}
    </>
  );
}

export function GlobalVoiceIndicator() {
  const voice = useVoice();
  const active =
    voice !== null && (voice.snapshot.phase.kind !== "idle" || voice.snapshot.notice !== null);
  const inventory = useMicrophoneInventory(active);
  if (voice === null) return null;
  const { controller, snapshot } = voice;
  const { phase, notice } = snapshot;
  const orphaned =
    phase.kind !== "idle" &&
    (phase.targetId === null || !snapshot.mounted.includes(phase.targetId));

  return (
    <>
      <span role="status" data-voice-status className="sr-only">
        {voiceAnnouncement(snapshot, inventory)}
      </span>
      {(orphaned || notice !== null) && (
        <div className="pointer-events-none absolute inset-x-0 bottom-5 z-40 flex justify-center px-4">
          <div className="pointer-events-auto flex max-w-[min(28rem,100%)] min-w-64 items-center rounded-row bg-menu py-1 pl-3 shadow-menu">
            <IndicatorBody controller={controller} snapshot={snapshot} />
          </div>
        </div>
      )}
    </>
  );
}
