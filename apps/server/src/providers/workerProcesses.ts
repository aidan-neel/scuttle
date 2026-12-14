const roots = new Set<number>();

export const workerPids = () => [...roots];

export const trackWorker = (proc: Bun.Subprocess, delegationId: string | undefined) => {
  if (!delegationId) return;
  roots.add(proc.pid);
  void proc.exited.then(() => roots.delete(proc.pid));
};
