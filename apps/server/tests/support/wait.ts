type Condition = () => boolean | Promise<boolean>;

export const makeWaitUntil =
  (defaultMs: number, intervalMs = 10) =>
  async (fn: Condition, ms = defaultMs) => {
    for (let end = Date.now() + ms; Date.now() < end; await Bun.sleep(intervalMs))
      if (await fn()) return;
    throw new Error("Timed out waiting for condition.");
  };

export const waitUntil = makeWaitUntil(6_000);
