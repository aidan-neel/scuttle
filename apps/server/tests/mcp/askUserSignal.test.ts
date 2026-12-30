import { expect, it } from "bun:test";
import { withHarness } from "../support/scuttleMcpHarness.ts";

it("tells a waiting question when its caller hangs up", async () => {
  const asked = Promise.withResolvers<AbortSignal | undefined>();
  await withHarness(
    async ({ handler, issued }) => {
      const caller = new AbortController();
      const response = handler(
        new Request("http://scuttle.local/mcp", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: issued.authorizationHeader,
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: {
              name: "scuttle_ask_user",
              arguments: {
                questions: [{ question: "Ship it?", options: [{ label: "Yes" }, { label: "No" }] }],
              },
            },
          }),
          signal: caller.signal,
        }),
      );
      const signal = await asked.promise;
      expect(signal?.aborted).toBe(false);
      caller.abort();
      expect(signal?.aborted).toBe(true);
      await response;
    },
    () => ({
      askUser: (_ctx, _input, { signal }) =>
        new Promise((resolve) => {
          signal?.addEventListener("abort", () =>
            resolve({ answered: false, dismissed: true, answers: {} }),
          );
          asked.resolve(signal);
        }),
    }),
  );
});
