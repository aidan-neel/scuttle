export interface TokenHolder {
  readonly authToken: string;
}

export const bearer = (token: string): Record<string, string> => ({
  Authorization: `Bearer ${token}`,
});

/** `fetch` for a test that calls a running server as its owner. */
export const signedInFetch =
  ({ authToken }: TokenHolder) =>
  (url: string, init: RequestInit = {}): Promise<Response> => {
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${authToken}`);
    return fetch(url, { ...init, headers });
  };

/** The header an agent's shell adds with `-H "$SCUTTLE_API_AUTH"`. */
export const agentHeaders = (env: Record<string, string> | undefined): Record<string, string> => {
  const [name, value] = env?.SCUTTLE_API_AUTH?.split(": ") ?? [];
  if (name === undefined || value === undefined) throw new Error("SCUTTLE_API_AUTH is not set.");
  return { [name]: value };
};
