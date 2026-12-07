import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { ProviderLoginSession } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as ServerConfig from "../../src/config.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import * as ProviderAuthService from "../../src/providers/ProviderAuthService.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import * as ProviderService from "../../src/services/ProviderService.ts";
import { writeFakeScript } from "./fakeProvider.ts";
import { waitUntil } from "./wait.ts";

const FAKE_CLAUDE = `
import * as fs from "node:fs";
import * as path from "node:path";
import { spawn } from "node:child_process";
const args = process.argv.slice(2);
const mode = process.env.FAKE_MODE ?? "url";
const configDir = process.env.CLAUDE_CONFIG_DIR;
const record = (name, value) => fs.writeFileSync(path.join(process.env.FAKE_DIR, name), value);
const credentials = path.join(configDir, ".credentials.json");
if (args[0] === "--version") { console.log("claude 2.1.0"); process.exit(0); }
if (args[0] === "auth" && args[1] === "status") {
  await new Promise((resolve) => setTimeout(resolve, Number(process.env.FAKE_STATUS_DELAY_MS ?? 0)));
  console.log(JSON.stringify({ loggedIn: fs.existsSync(credentials), email: "dev@example.com", token: "sk-ant-oat-SECRETSECRET" }));
  process.exit(0);
}
if (args[0] === "auth" && args[1] === "logout") {
  fs.rmSync(credentials, { force: true });
  record("logout", "1");
  process.exit(0);
}
if (args[0] === "auth" && args[1] === "login") {
  record("pid", String(process.pid));
  record("pid-" + process.pid, "1");
  record("env", process.env.ANTHROPIC_API_KEY ?? "");
  record("browser", process.env.BROWSER ?? "unset");
  if (mode === "tree") {
    const child = spawn("sleep", ["300"], { stdio: "ignore" });
    record("grandchild", String(child.pid));
  }
  const signIn = () => fs.writeFileSync(credentials, "{}");
  console.log("Opening browser to sign in…");
  console.log("If the browser didn't open, visit:");
  console.log("https://claude.ai/oauth/authorize?code=true&client_id=abc&state=xyz");
  process.stdout.write("Paste code here if prompted > ");
  if (mode === "fail") { console.error("Error: bad token sk-ant-api03-ABCDEFGHIJKLMNOP"); process.exit(1); }
  if (mode === "noauth") process.exit(0);
  if (mode === "ok") setTimeout(() => { signIn(); process.exit(0); }, 50);
  if (mode === "code") process.stdin.on("data", (data) => { record("code", String(data)); signIn(); process.exit(0); });
  setInterval(() => {}, 1000);
}
`;

const FAKE_CODEX = `
import * as fs from "node:fs";
import * as path from "node:path";
const args = process.argv.slice(2);
const record = (name, value) => fs.writeFileSync(path.join(process.env.FAKE_DIR, name), value);
if (args[0] === "--version") { console.log("codex 1.0.0"); process.exit(0); }
if (args[0] === "login" && args[1] === "status") { console.error("Logged in using ChatGPT"); process.exit(0); }
if (args[0] === "login" && args[1] === "--with-api-key") {
  let input = "";
  process.stdin.on("data", (chunk) => { input += chunk; });
  process.stdin.on("end", () => { record("stored-key", input.trim()); process.exit(process.env.FAKE_STORE_FAIL ? 1 : 0); });
} else if (args[0] === "logout") {
  record("logout", "1");
  process.exit(0);
} else if (args[0] === "login") {
  record("pid", String(process.pid));
  console.log("Starting local login server on http://localhost:1455.");
  console.log("If your browser did not open, navigate to this URL to authenticate:");
  console.log("");
  console.log("https://auth.openai.com/oauth/authorize?response_type=code&client_id=app_1");
  setInterval(() => {}, 1000);
} else {
  process.exit(1);
}
`;

const FAKE_COPILOT = `
import * as fs from "node:fs";
import * as path from "node:path";
const args = process.argv.slice(2);
if (args[0] === "--version") { console.log("copilot 1.0.0"); process.exit(0); }
if (args[0] === "login") {
  fs.writeFileSync(path.join(process.env.FAKE_DIR, "pid"), String(process.pid));
  console.log("To authenticate, visit https://github.com/login/device and enter code ABCD-1234.");
  setInterval(() => {}, 1000);
} else {
  process.exit(1);
}
`;

export const pidIsAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

export interface AuthHarness {
  readonly dataDir: string;
  readonly fakeDir: string;
  readonly configDir: string;
  readonly run: <A, E>(
    effect: Effect.Effect<
      A,
      E,
      ProviderAuthService.ProviderAuthService | ProviderService.ProviderService
    >,
  ) => Promise<A>;
  readonly auth: <A, E>(
    use: (service: ProviderAuthService.ProviderAuthService["Service"]) => Effect.Effect<A, E>,
  ) => Promise<A>;
  readonly session: (id: ProviderId) => Promise<ProviderLoginSession>;
  readonly cancel: (id: ProviderId) => Promise<ProviderLoginSession>;
  readonly readFake: (name: string) => string;
  readonly fakePid: () => number;
  readonly dispose: () => Promise<void>;
  readonly useFake: (
    kind: "claude" | "codex" | "copilot",
    env?: Record<string, string>,
    options?: { readonly clearApiKey?: boolean },
  ) => Promise<void>;
  readonly waitForState: (
    id: string,
    kind: ProviderLoginSession["state"]["kind"],
  ) => Promise<ProviderLoginSession>;
}

export const makeAuthHarness = (
  root: string,
  options: ProviderAuthService.ProviderAuthOptions = {},
): AuthHarness => {
  const dataDir = NodePath.join(root, "data");
  const fakeDir = NodePath.join(root, "fake");
  const configDir = NodePath.join(root, "claude-config");
  for (const dir of [dataDir, fakeDir, configDir]) NodeFS.mkdirSync(dir, { recursive: true });

  const scripts = {
    claude: writeFakeScript(root, "fake-claude", FAKE_CLAUDE),
    codex: writeFakeScript(root, "fake-codex", FAKE_CODEX),
    copilot: writeFakeScript(root, "fake-copilot", FAKE_COPILOT),
  };
  const configLayer = ServerConfig.layer({ dbPath: ":memory:", dataDir });
  const providerLayer = ProviderService.layer.pipe(
    Layer.provide(configLayer),
    Layer.provide(Sqlite.layer.pipe(Layer.provide(configLayer))),
    Layer.provide(EventBus.layer),
  );
  const authLayer = ProviderAuthService.makeLayer(options).pipe(
    Layer.provide(configLayer),
    Layer.provide(providerLayer),
  );
  const runtime = ManagedRuntime.make(Layer.mergeAll(providerLayer, authLayer));
  const run: AuthHarness["run"] = (effect) => runtime.runPromise(effect);
  const session = async (id: ProviderId): Promise<ProviderLoginSession> => {
    const info = await run(
      Effect.gen(function* () {
        const auth = yield* ProviderAuthService.ProviderAuthService;
        return yield* auth.getInfo(id);
      }),
    );
    if (info.login === null) throw new Error(`No sign-in session for ${id}.`);
    return info.login;
  };

  return {
    dataDir,
    fakeDir,
    configDir,
    run,
    auth: (use) =>
      run(
        Effect.gen(function* () {
          return yield* use(yield* ProviderAuthService.ProviderAuthService);
        }),
      ),
    session,
    cancel: async (id) => {
      const current = await session(id);
      return run(
        Effect.gen(function* () {
          const auth = yield* ProviderAuthService.ProviderAuthService;
          return yield* auth.cancelLogin(id, current.id);
        }),
      );
    },
    readFake: (name) => NodeFS.readFileSync(NodePath.join(fakeDir, name), "utf8"),
    fakePid: () => Number(NodeFS.readFileSync(NodePath.join(fakeDir, "pid"), "utf8")),
    dispose: () => runtime.dispose(),
    useFake: async (kind, env = {}, { clearApiKey = true } = {}) => {
      await run(
        Effect.gen(function* () {
          const providers = yield* ProviderService.ProviderService;
          yield* providers.updateConfig(ProviderId.make(kind), {
            binaryPath: scripts[kind],
            env: {
              FAKE_DIR: fakeDir,
              CLAUDE_CONFIG_DIR: configDir,
              CODEX_HOME: NodePath.join(root, "codex-home"),
              ...(clearApiKey ? { ANTHROPIC_API_KEY: "" } : {}),
              ...env,
            },
          });
        }),
      );
    },
    waitForState: async (id, kind) => {
      let found: ProviderLoginSession | undefined;
      await waitUntil(async () => {
        found = await session(ProviderId.make(id));
        return found.state.kind === kind;
      }, 8_000);
      return found!;
    },
  };
};
