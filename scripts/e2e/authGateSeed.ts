import type { Page } from "./cdpDriver.ts";

export const AUTH_GATE_KEY = "scuttle.authGate.v1";

/** "guest" starts a page past the startup sign-in gate, the way a returning guest launches. */
export type AuthGateSeed = "guest" | "unset";

const SEED_GUEST_ENTRY = `(() => {
  try {
    if (localStorage.getItem(${JSON.stringify(AUTH_GATE_KEY)}) === null) {
      localStorage.setItem(${JSON.stringify(AUTH_GATE_KEY)}, "guest");
    }
  } catch {}
})()`;

export const seedAuthGate = async (page: Page, seed: AuthGateSeed): Promise<void> => {
  if (seed === "guest") await page.addInitScript(SEED_GUEST_ENTRY);
};
