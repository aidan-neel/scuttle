import { afterEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { ProviderId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as ProviderService from "../../src/services/ProviderService.ts";
import { writeFakeScript } from "../support/fakeProvider.ts";
import { type AuthHarness, makeAuthHarness, pidIsAlive } from "../support/providerAuthHarness.ts";
import { useTempDirs } from "../support/tempDirs.ts";
import { waitUntil } from "../support/wait.ts";

const temp = useTempDirs();
const claude = ProviderId.make("claude");
let harness: AuthHarness | undefined;

afterEach(async () => {
  await harness?.dispose();
  harness = undefined;
});

const setup = async (
  options: Parameters<typeof makeAuthHarness>[1] = {},
  env: Record<string, string> = {},
) => {
  harness = makeAuthHarness(temp.make("scuttle-auth-"), options);
  await harness.useFake("claude", env);
  return harness;
};

describe("ProviderAuthService login", () => {
  it("surfaces the claude URL and paste-code prompt, then connects once the code is submitted", async () => {
    const h = await setup({}, { FAKE_MODE: "code" });

    const started = await h.auth((s) => s.startLogin(claude));
    expect(started.state.kind).toBe("starting");
    expect(started.expiresAt > started.startedAt).toBe(true);

    await h.waitForState("claude", "awaiting_user");
    await waitUntil(async () => {
      const { state } = await h.session(claude);
      return state.kind === "awaiting_user" && state.acceptsCode;
    });
    const waiting = await h.session(claude);
    expect(waiting.state).toEqual({
      kind: "awaiting_user",
      url: "https://claude.ai/oauth/authorize?code=true&client_id=abc&state=xyz",
      code: null,
      acceptsCode: true,
      message: "Finish signing in in your browser, then paste the code it shows.",
    });

    await h.auth((s) => s.submitLoginCode(claude, started.id, "AUTH-CODE-1\n"));
    const done = await h.waitForState("claude", "connected");

    expect(h.readFake("code")).toBe("AUTH-CODE-1\n");
    expect(done.id).toBe(started.id);
    const info = await h.auth((s) => s.getInfo(claude));
    expect(info.status).toEqual({
      kind: "connected",
      method: "account",
      account: "dev@example.com",
    });
    expect(info.login?.state.kind).toBe("connected");
    expect(JSON.stringify(info)).not.toContain("SECRET");
  });

  it("connects when the CLI exits cleanly and the refreshed snapshot is ready", async () => {
    const h = await setup({}, { FAKE_MODE: "ok" });

    await h.auth((s) => s.startLogin(claude));

    expect((await h.waitForState("claude", "connected")).state).toEqual({ kind: "connected" });
    expect(pidIsAlive(h.fakePid())).toBe(false);
  });

  it("fails with not_authenticated when the CLI exits 0 but the provider is still signed out", async () => {
    const h = await setup({}, { FAKE_MODE: "noauth" });

    await h.auth((s) => s.startLogin(claude));
    const failed = await h.waitForState("claude", "failed");

    expect(failed.state).toEqual({
      kind: "failed",
      reason: "not_authenticated",
      message: "Claude Code finished login but still reports signed out. Try again.",
    });
  });

  it("fails with a redacted last line when the CLI exits non-zero", async () => {
    const h = await setup({}, { FAKE_MODE: "fail" });

    await h.auth((s) => s.startLogin(claude));
    const failed = await h.waitForState("claude", "failed");

    expect(failed.state.kind === "failed" && failed.state.reason).toBe("exited");
    const message = failed.state.kind === "failed" ? failed.state.message : "";
    expect(message).toContain("Claude Code sign-in didn't finish");
    expect(message).not.toContain("sk-ant");
    expect(message.length).toBeLessThan(300);
  });

  it("kills the process and reports a timeout when the login takes too long", async () => {
    const h = await setup({ loginTimeoutMs: 600 });

    await h.auth((s) => s.startLogin(claude));
    await h.waitForState("claude", "awaiting_user");
    const pid = h.fakePid();
    expect(pidIsAlive(pid)).toBe(true);

    const failed = await h.waitForState("claude", "failed");

    expect(failed.state.kind === "failed" && failed.state.reason).toBe("timeout");
    expect(failed.state.kind === "failed" && failed.state.message).toStartWith(
      "Sign-in timed out after",
    );
    await waitUntil(() => !pidIsAlive(pid), 4_000);
  });

  it("describes the default timeout as 10 minutes", async () => {
    const h = await setup();

    const started = await h.auth((s) => s.startLogin(claude));

    expect(Date.parse(started.expiresAt) - Date.parse(started.startedAt)).toBe(10 * 60_000);
    await h.cancel(claude);
  });

  it("cancels a live login and leaves no process behind", async () => {
    const h = await setup();

    await h.auth((s) => s.startLogin(claude));
    await h.waitForState("claude", "awaiting_user");
    const pid = h.fakePid();

    const cancelled = await h.cancel(claude);

    expect(cancelled.state).toEqual({ kind: "cancelled" });
    expect(pidIsAlive(pid)).toBe(false);
    expect((await h.session(claude)).state.kind).toBe("cancelled");
  });

  it("cancels the previous login when a new one starts", async () => {
    const h = await setup();

    const first = await h.auth((s) => s.startLogin(claude));
    await h.waitForState("claude", "awaiting_user");
    const firstPid = h.fakePid();
    const second = await h.auth((s) => s.startLogin(claude));

    expect(second.id).not.toBe(first.id);
    expect(pidIsAlive(firstPid)).toBe(false);
    await h.cancel(claude);
  });

  it("kills every live login process when the layer shuts down", async () => {
    const h = await setup();
    await h.auth((s) => s.startLogin(claude));
    await h.waitForState("claude", "awaiting_user");
    const pid = h.fakePid();

    await h.dispose();
    harness = undefined;

    expect(pidIsAlive(pid)).toBe(false);
  });

  it("rejects a code when the session is not awaiting the user", async () => {
    const h = await setup({}, { FAKE_MODE: "ok" });
    const missing = await h.auth((s) => Effect.flip(s.submitLoginCode(claude, "none", "x")));
    expect(missing.httpStatus).toBe(404);

    const started = await h.auth((s) => s.startLogin(claude));
    await h.waitForState("claude", "connected");
    const finished = await h.auth((s) => Effect.flip(s.submitLoginCode(claude, started.id, "x")));

    expect(finished.httpStatus).toBe(409);
  });

  it("reports 404 when no login was started and drops finished sessions after retention", async () => {
    let clock = 1_000_000;
    const h = await setup({ now: () => clock, retentionMs: 5 * 60_000 }, { FAKE_MODE: "ok" });
    expect((await h.auth((s) => Effect.flip(s.getLogin(claude, "none")))).httpStatus).toBe(404);

    const started = await h.auth((s) => s.startLogin(claude));
    await h.waitForState("claude", "connected");
    clock += 4 * 60_000;
    expect((await h.session(claude)).state.kind).toBe("connected");

    clock += 2 * 60_000;
    expect((await h.auth((s) => Effect.flip(s.getLogin(claude, started.id)))).httpStatus).toBe(404);
    expect((await h.auth((s) => s.getInfo(claude))).login).toBeNull();
  });

  it("fails immediately with an install hint when the CLI is not installed", async () => {
    const h = await setup();
    await h.run(
      Effect.gen(function* () {
        const providers = yield* ProviderService.ProviderService;
        yield* providers.updateConfig(claude, { binaryPath: NodePath.join(h.dataDir, "missing") });
      }),
    );

    const session = await h.auth((s) => s.startLogin(claude));

    expect(session.state).toEqual({
      kind: "failed",
      reason: "spawn",
      message:
        "Claude Code isn't installed. Install it with `npm i -g @anthropic-ai/claude-code` and try again.",
    });
    expect((await h.auth((s) => s.getInfo(claude))).status.kind).toBe("not_installed");
  });

  it("tells terminal-only and login-less providers what to do instead of starting a login", async () => {
    const h = await setup();

    const opencode = await h.auth((s) => Effect.flip(s.startLogin(ProviderId.make("opencode"))));
    const devin = await h.auth((s) => Effect.flip(s.startLogin(ProviderId.make("devin"))));

    expect(opencode.httpStatus).toBe(400);
    expect(opencode.message).toBe(
      "Run `opencode auth login` in a terminal to sign in to OpenCode.",
    );
    expect(devin.httpStatus).toBe(400);
    expect(devin.message).toContain("`devin auth login`");
    const unknown = await h.auth((s) => Effect.flip(s.startLogin(ProviderId.make("nope"))));
    expect(unknown.httpStatus).toBe(404);
  });

  it("shows a terminal command that targets the instance's own home", async () => {
    if (process.platform === "win32") return;
    const h = await setup();
    const opencode = ProviderId.make("opencode");
    await h.run(
      Effect.gen(function* () {
        const providers = yield* ProviderService.ProviderService;
        yield* providers.updateConfig(opencode, {
          shadowHomePath: NodePath.join(h.dataDir, "providers", "opencode", "work"),
        });
      }),
    );

    const info = await h.auth((s) => s.getInfo(opencode));
    const refused = await h.auth((s) => Effect.flip(s.startLogin(opencode)));

    const home = NodePath.join(h.dataDir, "providers", "opencode", "work");
    expect(
      info.capabilities.login.kind === "terminal" && info.capabilities.login.command,
    ).toStartWith(`XDG_CONFIG_HOME='${NodePath.join(home, "config")}`);
    expect(
      info.capabilities.login.kind === "terminal" && info.capabilities.login.command,
    ).toEndWith(" opencode auth login");
    expect(refused.message).toContain("XDG_CONFIG_HOME=");
    expect(JSON.stringify(info.capabilities)).not.toContain("API_KEY");
  });

  it("extracts the codex auth URL and ignores the localhost callback server", async () => {
    const h = makeAuthHarness(temp.make("scuttle-auth-"));
    harness = h;
    await h.useFake("codex");
    const codex = ProviderId.make("codex");

    await h.auth((s) => s.startLogin(codex));
    const waiting = await h.waitForState("codex", "awaiting_user");

    expect(waiting.state).toMatchObject({
      kind: "awaiting_user",
      url: "https://auth.openai.com/oauth/authorize?response_type=code&client_id=app_1",
      acceptsCode: false,
    });
    const pid = h.fakePid();
    await h.cancel(codex);
    expect(pidIsAlive(pid)).toBe(false);
  });

  it("shows the Devin terminal login and account and signs out through the configured launcher", async () => {
    const root = temp.make("scuttle-auth-devin-");
    const h = makeAuthHarness(root);
    harness = h;
    const id = ProviderId.make("devin");
    const script = NodePath.join(root, "devin.ts");
    NodeFS.writeFileSync(
      script,
      [
        'import {existsSync,writeFileSync} from "node:fs";',
        'const command = process.argv.slice(2).join(" ");',
        "const signedOut = process.env.SIGN_OUT_FILE;",
        'if (command === "--version") console.log("devin 1.2.3");',
        'if (command === "auth logout") writeFileSync(signedOut,"yes");',
        'if (command === "auth status") console.log(existsSync(signedOut) ? "Signed out" : "Email: dev@example.com");',
      ].join("\n"),
    );

    await h.run(
      Effect.gen(function* () {
        const providers = yield* ProviderService.ProviderService;
        yield* providers.updateConfig(id, {
          binaryPath: process.execPath,
          launchArgs: '"' + script + '"',
          env: {
            SIGN_OUT_FILE: NodePath.join(root, "out"),
            DEVIN_API_KEY: "",
            WINDSURF_API_KEY: "",
          },
        });
      }),
    );
    const info = await h.auth((s) => s.getInfo(id));

    expect(info.capabilities.login).toEqual({ kind: "terminal", command: "devin auth login" });
    expect(info.status).toEqual({
      kind: "connected",
      method: "account",
      account: "dev@example.com",
    });
    expect((await h.auth((s) => s.signOut(id))).status.kind).toBe("signed_out");
  });

  it("shows the Mistral Vibe setup command when no key is configured", async () => {
    const root = temp.make("scuttle-auth-vibe-");
    const h = makeAuthHarness(root);
    harness = h;
    const id = ProviderId.make("mistral-vibe");
    const script = NodePath.join(root, "vibe.ts");
    NodeFS.writeFileSync(
      script,
      'if (process.argv.slice(2).includes("--version")) console.log("vibe 3.0.3");',
    );

    await h.run(
      Effect.gen(function* () {
        const providers = yield* ProviderService.ProviderService;
        yield* providers.updateConfig(id, {
          binaryPath: process.execPath,
          launchArgs: '"' + script + '"',
          env: { MISTRAL_API_KEY: "", VIBE_HOME: NodePath.join(root, "vibe-home") },
        });
      }),
    );
    const info = await h.auth((s) => s.getInfo(id));
    const refused = await h.auth((s) => Effect.flip(s.startLogin(id)));

    expect(info.capabilities.login.kind).toBe("terminal");
    expect(
      info.capabilities.login.kind === "terminal" && info.capabilities.login.command,
    ).toEndWith("vibe --setup");
    expect(info.status.kind).toBe("signed_out");
    expect(refused.message).toContain("vibe --setup");
  });

  it("runs built-in antigravity login through isolated `acp --gemini-dir ... --app-data-dir antigravity-acp --login`", async () => {
    const root = temp.make("scuttle-auth-agy-");
    const h = makeAuthHarness(root);
    harness = h;
    const id = ProviderId.make("antigravity");
    const logPath = NodePath.join(root, "agy-login.json");
    const binaryPath = writeFakeScript(
      root,
      "agy",
      [
        'import { writeFileSync } from "node:fs";',
        "const args = process.argv.slice(2);",
        'if (args[0] === "acp" && args.includes("--login")) {',
        `  writeFileSync(${JSON.stringify(logPath)}, JSON.stringify({ args, fileToken: process.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE, ssh: process.env.SSH_CONNECTION, oauth: process.env.AGY_ACP_ENABLE_OAUTH ?? null, display: process.env.DISPLAY ?? null }));`,
        '  console.log("Open this link in a browser to log in with Google: https://accounts.google.com/o/oauth2/auth?client_id=1071006060591&redirect_uri=https%3A%2F%2Fantigravity.google%2Foauth-callback");',
        '  console.log("Then paste the authorization code, or the full URL of the page you land on, and press Enter:");',
        "  process.stdin.resume();",
        "  process.stdin.once('data', () => process.exit(0));",
        "} else {",
        "  process.exit(0);",
        "}",
      ].join("\n"),
    );

    await h.run(
      Effect.gen(function* () {
        const providers = yield* ProviderService.ProviderService;
        yield* providers.updateConfig(id, { binaryPath });
      }),
    );

    const started = await h.auth((s) => s.startLogin(id));
    const waiting = await h.waitForState("antigravity", "awaiting_user");

    expect(waiting.state).toMatchObject({
      kind: "awaiting_user",
      url: "https://accounts.google.com/o/oauth2/auth?client_id=1071006060591&redirect_uri=https%3A%2F%2Fantigravity.google%2Foauth-callback",
      acceptsCode: true,
    });
    const recorded = JSON.parse(NodeFS.readFileSync(logPath, "utf8")) as {
      args: string[];
      fileToken: string;
      ssh: string;
      oauth: string | null;
      display: string | null;
    };
    expect(recorded.args[0]).toBe("acp");
    expect(recorded.args[1]).toBe("--gemini-dir");
    expect(recorded.args.slice(3)).toEqual(["--app-data-dir", "antigravity-acp", "--login"]);
    expect(recorded.fileToken).toBe("1");
    expect(recorded.ssh).toBe("127.0.0.1 0 127.0.0.1 0");
    expect(recorded.oauth).toBeNull();
    expect(recorded.display).toBeNull();
    await h.cancel(id);
    expect(started.providerId).toBe(id);
  });

  it("lists info for every provider in the same order as the provider list", async () => {
    const h = await setup();

    const infos = await h.auth((s) => s.listInfo());

    expect(infos.map((info) => String(info.providerId))).toEqual([
      "claude",
      "codex",
      "antigravity",
      "opencode",
      "muse",
      "devin",
      "mistral-vibe",
      "cursor",
    ]);
    expect(NodeFS.existsSync(NodePath.join(h.dataDir, "credentials"))).toBe(false);
  });
});
