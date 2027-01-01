import { loginUrl, readServerToken } from "../../apps/server/src/auth/serverToken.ts";

export interface SessionCookie {
  readonly name: string;
  readonly value: string;
}

/** How test clients reach a server that may be too old to have a login. */
export interface SignIn {
  readonly headers: Readonly<Record<string, string>>;
  readonly cookie: SessionCookie | null;
}

export const signInTo = async (serverUrl: string, dataDir: string): Promise<SignIn> => {
  const token = readServerToken(dataDir);
  if (token === null) return { headers: {}, cookie: null };

  const response = await fetch(loginUrl(serverUrl, token), { redirect: "manual" });
  const [, name, value] = /^([^=]+)=([^;]+)/.exec(response.headers.get("set-cookie") ?? "") ?? [];
  if (name === undefined || value === undefined)
    throw new Error(`Could not sign in to ${serverUrl}: HTTP ${response.status}`);
  return { headers: { Authorization: `Bearer ${token}` }, cookie: { name, value } };
};
