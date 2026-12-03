export const waitUntil = async (fn: () => boolean | Promise<boolean>, ms = 6_000) => {
  for (let end = Date.now() + ms; Date.now() < end; await Bun.sleep(10)) if (await fn()) return;
  throw new Error("Timed out waiting for condition.");
};
