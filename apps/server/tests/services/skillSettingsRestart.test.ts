import { describe, expect, it } from "bun:test";
import * as NodePath from "node:path";
import { SkillSettings } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { signedInFetch } from "../support/signedIn.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const SERVER_MAIN = NodePath.resolve(import.meta.dir, "../../src/main.ts");
const READY = "SCUTTLE_SERVER_READY ";
const BOOT_TIMEOUT_MS = 30_000;

const decodeSettings = Schema.decodeUnknownSync(SkillSettings);
const decodeReady = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ url: Schema.String, token: Schema.String })),
);
const decodeWorkspace = Schema.decodeUnknownSync(Schema.Struct({ skillSettings: SkillSettings }));

type Api = (path: string, init?: RequestInit) => Promise<Response>;

const readyApi = async (stdout: ReadableStream<Uint8Array>): Promise<Api> => {
  const decoder = new TextDecoder();
  let buffered = "";
  for await (const chunk of stdout) {
    buffered += decoder.decode(chunk, { stream: true });
    const complete = buffered.split("\n").slice(0, -1);
    const line = complete.find((entry) => entry.startsWith(READY));
    if (line === undefined) continue;
    const { url, token } = decodeReady(line.slice(READY.length));
    return (path, init) => signedInFetch({ authToken: token })(url + path, init);
  }
  throw new Error("The server exited before it printed its ready line.");
};

/** Boots the real server process on `root/state.sqlite`, runs `body`, then stops the process. */
const withServer = async (root: string, body: (api: Api) => Promise<void>) => {
  const server = Bun.spawn([process.execPath, SERVER_MAIN], {
    cwd: root,
    env: {
      PATH: process.env.PATH ?? "",
      HOME: NodePath.join(root, "home"),
      SCUTTLE_DB_PATH: NodePath.join(root, "state.sqlite"),
      SCUTTLE_DATA_DIR: NodePath.join(root, "data"),
      SCUTTLE_HOST: "127.0.0.1",
      SCUTTLE_PORT: "0",
      SCUTTLE_READY_TOKEN: "1",
      SCUTTLE_SEED_CWD_PROJECT: "0",
      SCUTTLE_TELEMETRY: "0",
      SCUTTLE_DISABLE_STARTUP_PROBES: "1",
      SCUTTLE_CONNECT_URL: "http://127.0.0.1:9",
    },
    stdout: "pipe",
    stderr: "ignore",
  });
  try {
    const timeout = Bun.sleep(BOOT_TIMEOUT_MS).then(() => {
      throw new Error(`The server did not start within ${BOOT_TIMEOUT_MS}ms.`);
    });
    await body(await Promise.race([readyApi(server.stdout), timeout]));
  } finally {
    server.kill();
    await server.exited;
  }
};

const patchSettings = async (api: Api, input: Record<string, boolean>) => {
  const res = await api("/api/skill-settings", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  expect(res.status).toBe(200);
};

const readSettings = async (api: Api) => {
  const settings = decodeSettings(await (await api("/api/skill-settings")).json());
  const workspace = decodeWorkspace(await (await api("/api/workspace")).json());
  expect(workspace.skillSettings).toEqual(settings);
  return settings;
};

describe("skill settings on disk", () => {
  const temp = useTempDirs();

  it("survive a full server process restart after dismiss, enable, and disable", async () => {
    const root = temp.make("scuttle-skill-restart-");
    const steps = [
      {
        input: { optInPromptResolved: true },
        after: { enabled: false, optInPromptResolved: true },
      },
      { input: { enabled: true }, after: { enabled: true, optInPromptResolved: true } },
      { input: { enabled: false }, after: { enabled: false, optInPromptResolved: true } },
    ];

    await withServer(root, async (api) => {
      expect(await readSettings(api)).toEqual({ enabled: false, optInPromptResolved: false });
    });
    for (const { input, after } of steps) {
      await withServer(root, (api) => patchSettings(api, input));
      await withServer(root, async (api) => {
        expect(await readSettings(api)).toEqual(after);
      });
    }
  }, 120_000);

  it("keep skills enabled and the prompt resolved after a restart when enabled from a fresh database", async () => {
    const root = temp.make("scuttle-skill-enable-");
    await withServer(root, (api) => patchSettings(api, { enabled: true }));
    await withServer(root, async (api) => {
      expect(await readSettings(api)).toEqual({ enabled: true, optInPromptResolved: true });
    });
  }, 60_000);
});
