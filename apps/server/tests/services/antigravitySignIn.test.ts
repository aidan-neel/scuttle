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
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
const args = process.argv.slice(2);
const marker = process.env.FAKE_DIR + "/attempt";
const geminiIdx = args.indexOf("--gemini-dir");
const geminiDir = geminiIdx >= 0 ? args[geminiIdx + 1] : null;
const appDataIdx = args.indexOf("--app-data-dir");
const appDataDir = appDataIdx >= 0 ? args[appDataIdx + 1] : null;
if (args[0] === "--version") { console.log("1.6.1"); process.exit(0); }
if (args[0] === "acp" && args.includes("--login")) {
  if (!geminiDir || appDataDir !== "antigravity-acp") process.exit(2);
  if (process.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE !== "1" || !process.env.SSH_CONNECTION) process.exit(3);
  if (process.env.DISPLAY || process.env.WAYLAND_DISPLAY || process.env.AGY_ACP_ENABLE_OAUTH) process.exit(4);
  const settings = JSON.parse(readFileSync(join(geminiDir, "antigravity-acp", "settings.json"), "utf8"));
  if (settings?.auth?.type !== "oauth-personal") process.exit(5);
  console.log("Open this link in a browser to log in with Google:");
  console.log("  https://accounts.google.com/o/oauth2/auth?redirect_uri=https%3A%2F%2Fantigravity.google%2Foauth-callback&state=test");
  console.log("Then paste the authorization code, or the full URL of the page you land on, and press Enter:");
  for await (const line of createInterface({input:process.stdin})) {
    if (line !== "https://antigravity.google/oauth-callback?code=sample") process.exit(1);
    writeFileSync(marker, "pending");
    process.exit(0);
  }
}
if (args[0] === "acp") {
  if (!geminiDir || appDataDir !== "antigravity-acp") process.exit(2);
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
  it(`Antigravity isolated acp --login is ${outcome} when the second ACP check ${outcome === "connected" ? "succeeds" : "still requires authentication"}`, async () => {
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
      const login = await h.auth((s) => s.startLogin(id));
      const waiting = await h.waitForState(id, "awaiting_user");
      expect(waiting.state).toMatchObject({
        acceptsCode: true,
        url: "https://accounts.google.com/o/oauth2/auth?redirect_uri=https%3A%2F%2Fantigravity.google%2Foauth-callback&state=test",
      });
      await h.auth((s) =>
        s.submitLoginCode(id, login.id, "https://antigravity.google/oauth-callback?code=sample"),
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
