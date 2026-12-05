export const fakeClock = (rolls: ReadonlyArray<number> = [0.5]) => {
  let now = 0;
  let roll = 0;
  const timers = new Map<number, { readonly at: number; readonly run: () => void }>();
  let nextId = 0;

  const advance = (ms: number) => {
    const until = now + ms;
    for (;;) {
      const due = [...timers]
        .filter(([, timer]) => timer.at <= until)
        .sort(([, a], [, b]) => a.at - b.at)[0];
      if (due === undefined) break;
      const [id, timer] = due;
      timers.delete(id);
      now = timer.at;
      timer.run();
    }
    now = until;
  };

  return {
    clock: {
      setTimer: (run: () => void, ms: number) => {
        nextId += 1;
        const id = nextId;
        timers.set(id, { at: now + ms, run });
        return () => timers.delete(id);
      },
      random: () => {
        const value = rolls[roll % rolls.length] ?? 0.5;
        roll += 1;
        return value;
      },
    },
    advance,
    pending: () => timers.size,
  };
};
