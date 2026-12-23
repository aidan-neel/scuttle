import type { Agent } from "@scuttle/contracts";
import {
  type BotAvatar,
  type BotColor,
  BOT_SHAPES,
  botAvatarFor,
  deriveBotAvatar,
} from "@scuttle/shared/botAvatar";
import type { WorkerMotif } from "@/components/ui/ditherPixels.ts";

/** A teammate keeps its own face. An unnamed worker wears a motif in its Lead's colour. */
export type WorkerLook =
  | { readonly kind: "bot"; readonly avatar: BotAvatar }
  | { readonly kind: "worker"; readonly motif: WorkerMotif; readonly color: BotColor };

interface WorkerSource {
  readonly key?: string | undefined;
  readonly childThreadId: string;
}

const WORKER_MOTIFS = ["ring", "blocks", "diamond", "frame"] as const;

const motifFor = (seed: string): WorkerMotif =>
  WORKER_MOTIFS[BOT_SHAPES.indexOf(deriveBotAvatar(seed).shape) % WORKER_MOTIFS.length] ?? "ring";

export const workerLook = (
  worker: WorkerSource,
  bot: Agent | undefined,
  lead: Agent | undefined,
): WorkerLook => {
  if (bot !== undefined) return { kind: "bot", avatar: botAvatarFor(bot) };

  return {
    kind: "worker",
    motif: motifFor(worker.key ?? worker.childThreadId),
    color: lead === undefined ? "blue" : botAvatarFor(lead).color,
  };
};
