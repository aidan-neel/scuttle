/** Holds at most one pending timeout, so scheduling again replaces it. */
export function createTimeoutSlot() {
  let timer: ReturnType<typeof setTimeout> | null = null;

  const clear = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };

  return {
    clear,
    schedule: (run: () => void, ms: number) => {
      clear();
      timer = setTimeout(() => {
        timer = null;
        run();
      }, ms);
    },
  };
}
