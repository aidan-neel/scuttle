import type { EnvironmentBinding, Thread } from "@scuttle/contracts";

/** Turns run in this server's processes, so a thread bound to another machine cannot start one here. */
export const remoteTurnBlockReason = (thread: Pick<Thread, "environment">): string | null =>
  thread.environment === undefined
    ? null
    : `This thread runs on ${thread.environment.name}, and Scuttle can't start turns on a linked environment from here yet. Move it back to This machine to keep working here.`;

/** Why a new thread can't start on the chosen machine, checked before anything is saved. */
export const remoteStartBlockReason = (environment: EnvironmentBinding | null): string | null =>
  environment === null
    ? null
    : `Scuttle can't start turns on ${environment.name} from here yet. Pick This machine to start this thread here.`;
