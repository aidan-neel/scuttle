import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { motifInk } from "@/components/ui/ditherPixels.ts";
import { WorkerMotifMark } from "@/components/ui/WorkerMotifMark.tsx";
import type { BotMood } from "@/lib/botMood.ts";
import type { WorkerLook } from "./workerLook.ts";

const DISC_SIZE = { sm: "size-4", row: "size-5", md: "size-6", chat: "size-7" } as const;

export function WorkerFace({
  look,
  size,
  mood = "idle",
}: {
  readonly look: WorkerLook;
  readonly size: keyof typeof DISC_SIZE;
  readonly mood?: BotMood | undefined;
}) {
  if (look.kind === "bot") return <BotIdenticon avatar={look.avatar} size={size} mood={mood} />;

  return (
    <WorkerMotifMark motif={look.motif} color={motifInk(look.color)} className={DISC_SIZE[size]} />
  );
}
