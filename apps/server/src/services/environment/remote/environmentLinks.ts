import type { EnvironmentId, LeadLinkPoll, LeadLinkRequest } from "@scuttle/contracts";

const HOLD_POLL_MS = 25_000;
/** How long a machine may go without polling before it counts as offline. */
const GRACE_MS = 10_000;

export type LinkOutcome =
  | { readonly kind: "answered"; readonly status: number; readonly body: unknown }
  | { readonly kind: "offline" }
  | { readonly kind: "timeout" };

interface Machine {
  aliases: ReadonlySet<EnvironmentId>;
  readonly waiting: LeadLinkRequest[];
  readonly answers: Map<string, (outcome: LinkOutcome) => void>;
  release: (() => void) | null;
  lost: ReturnType<typeof setTimeout> | undefined;
}

export interface EnvironmentLinksOptions {
  readonly holdMs?: number;
  readonly graceMs?: number;
}

/**
 * Machines that stay connected by polling this one, for a lead that moved here and left workers
 * behind. Requests to such a machine wait for its next poll, which it keeps open.
 */
export const makeEnvironmentLinks = (options: EnvironmentLinksOptions = {}) => {
  const machines = new Map<EnvironmentId, Machine>();
  const listeners = new Set<(id: EnvironmentId) => void>();

  const notify = (machine: Machine) => {
    for (const id of machine.aliases) for (const listener of listeners) listener(id);
  };

  const disconnect = (machine: Machine) => {
    clearTimeout(machine.lost);
    for (const id of machine.aliases) if (machines.get(id) === machine) machines.delete(id);
    machine.release?.();
    for (const answer of [...machine.answers.values()]) answer({ kind: "offline" });
    notify(machine);
  };

  /** Finds the machine that polls, or adds it, and postpones the moment it counts as offline. */
  const touch = (input: LeadLinkPoll) => {
    const known = input.aliases.map((id) => machines.get(id)).find((machine) => machine);
    const machine: Machine = known ?? {
      aliases: new Set(),
      waiting: [],
      answers: new Map(),
      release: null,
      lost: undefined,
    };
    machine.aliases = new Set([...machine.aliases, input.machine.id, ...input.aliases]);
    for (const id of machine.aliases) machines.set(id, machine);
    clearTimeout(machine.lost);
    machine.lost = setTimeout(() => disconnect(machine), options.graceMs ?? GRACE_MS);

    return { machine, isNew: known === undefined };
  };

  const hold = (machine: Machine, signal: AbortSignal) =>
    new Promise<void>((resolve) => {
      machine.release?.();
      clearTimeout(machine.lost);
      const release = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", release);
        resolve();
        if (machine.release !== release) return;

        machine.release = null;
        clearTimeout(machine.lost);
        machine.lost = setTimeout(() => disconnect(machine), options.graceMs ?? GRACE_MS);
      };
      const timer = setTimeout(release, options.holdMs ?? HOLD_POLL_MS);
      signal.addEventListener("abort", release);
      machine.release = release;
      if (signal.aborted) release();
    });

  const poll = async (
    input: LeadLinkPoll,
    signal: AbortSignal,
  ): Promise<ReadonlyArray<LeadLinkRequest>> => {
    const { machine, isNew } = touch(input);
    for (const { id, status, body } of input.replies) {
      machine.answers.get(id)?.({ kind: "answered", status, body });
    }
    if (isNew || input.changed) notify(machine);
    if (!input.wait) return [];

    if (machine.waiting.length === 0) await hold(machine, signal);
    return signal.aborted ? [] : machine.waiting.splice(0);
  };

  const send = (
    id: EnvironmentId,
    request: Omit<LeadLinkRequest, "id">,
    timeoutMs: number,
  ): Promise<LinkOutcome> => {
    const machine = machines.get(id);
    if (!machine) return Promise.resolve({ kind: "offline" });

    return new Promise((resolve) => {
      const requestId = crypto.randomUUID();
      const settle = (outcome: LinkOutcome) => {
        clearTimeout(timer);
        machine.answers.delete(requestId);
        const queued = machine.waiting.findIndex((item) => item.id === requestId);
        if (queued >= 0) machine.waiting.splice(queued, 1);
        resolve(outcome);
      };
      const timer = setTimeout(() => settle({ kind: "timeout" }), timeoutMs);
      machine.answers.set(requestId, settle);
      machine.waiting.push({ ...request, id: requestId });
      machine.release?.();
    });
  };

  return {
    poll,
    send,
    isConnected: (id: EnvironmentId) => machines.has(id),
    /** Reports a machine that connected, dropped, or has news. */
    onChange: (listener: (id: EnvironmentId) => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    dispose: () => {
      listeners.clear();
      for (const machine of new Set(machines.values())) disconnect(machine);
    },
  };
};

export type EnvironmentLinks = ReturnType<typeof makeEnvironmentLinks>;
