import { expect, it } from "bun:test";
import { ProviderId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as ProviderService from "../../src/services/ProviderService.ts";
import { writeFakeScript } from "../support/fakeProvider.ts";
import { makeAuthHarness } from "../support/providerAuthHarness.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const temp = useTempDirs();
const id = ProviderId.make("antigravity");

const cli = `
import { existsSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
const args = process.argv.slice(2).join(" ");
const marker = process.env.FAKE_DIR + "/attempt";
if (args === "--version") { console.log("1.5.30"); process.exit(0); }
if (args === "login --status") { console.log("Signed in"); process.exit(0); }
if (args === "login --no-browser") {
  console.log("Open this URL in a browser to sign in with Google:");
  console.log("https://accounts.google.com/example");
  console.log("Paste the authorization code (or full callback URL) and press Enter:");
  for await (const line of createInterface({input:process.stdin})) {
    if (line !== "https://example.test/callback?code=sample") process.exit(1);
    writeFileSync(marker, "pending");
    process.exit(0);
  }
}
if (args === "acp") {
  for await (const line of createInterface({input:process.stdin})) {
    const {id,method} = JSON.parse(line);
    if (id === undefined) continue;
    const ready = existsSync(marker + "-retry") && process.env.DENY !== "1";
    if (method === "session/new" && existsSync(marker)) writeFileSync(marker + "-retry", "");
    const reply = method === "initialize" ? { result:{protocolVersion:1} } :
      ready ? {result:{sessionId:"ok"}} : {error:{code:-32000,message:"Authentication required"}};
    console.log(JSON.stringify({jsonrpc:"2.0",id,...reply}));
  }
}
`;

for (const outcome of ["connected", "failed"] as const) {
  it(`Antigravity manual sign-in is ${outcome} when the second ACP check ${outcome === "connected" ? "succeeds" : "still requires authentication"}`, async () => {
    const dir = temp.make("scuttle-agy-login-");
    const h = makeAuthHarness(dir);
    try {
      const binaryPath = writeFakeScript(dir, "fake-agy", cli);
      await h.run(
        Effect.gen(function* () {
          const providers = yield* ProviderService.ProviderService;
          yield* providers.updateConfig(id, {
            binaryPath,
            env: { FAKE_DIR: dir, DENY: outcome === "failed" ? "1" : "0" },
          });
        }),
      );
      const login = await h.auth((s) => s.startLogin(id, { remote: true }));
      const waiting = await h.waitForState(id, "awaiting_user");
      expect(waiting.state).toMatchObject({
        acceptsCode: true,
        url: "https://accounts.google.com/example",
      });
      await h.auth((s) =>
        s.submitLoginCode(id, login.id, "https://example.test/callback?code=sample"),
      );
      expect((await h.waitForState(id, outcome)).state.kind).toBe(outcome);
      expect((await h.auth((s) => s.getInfo(id))).status.kind).toBe(
        outcome === "connected" ? "connected" : "signed_out",
      );
    } finally {
      await h.dispose();
    }
  });
}
