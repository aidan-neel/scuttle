import { createToken } from "./secretToken.ts";

export const LOGIN_CODE_LIFETIME_MS = 5 * 60 * 1000;
const MAX_CODES = 32;

/** One-time codes for links that pass through a command line, where the real token could leak. */
export const makeLoginCodes = (now: () => number = Date.now) => {
  const expiries = new Map<string, number>();

  return {
    issue: (): string => {
      const oldest = expiries.keys().next();
      if (expiries.size >= MAX_CODES && !oldest.done) expiries.delete(oldest.value);

      const code = createToken();
      expiries.set(code, now() + LOGIN_CODE_LIFETIME_MS);
      return code;
    },
    redeem: (code: string): boolean => {
      const expires = expiries.get(code) ?? 0;
      expiries.delete(code);
      return expires > now();
    },
  };
};
