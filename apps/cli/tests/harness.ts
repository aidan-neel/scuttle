import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { type Creds, credsPath } from "../src/creds.ts";
import type { CliDeps, ExecResult, ServeRequest } from "../src/deps.ts";

export interface Call {
  method: string;
  url: string;
  authorization: string | null;
  body: unknown;
}

export type Responder = (call: Call) => Response | Error;

export type ExecResponder = (command: readonly string[]) => ExecResult;

export const ok = (stdout = ""): ExecResult => ({ code: 0, stdout, stderr: "" });

export const failed = (stderr: string, code = 1): ExecResult => ({ code, stdout: "", stderr });

export interface Harness {
  deps: CliDeps;
  home: string;
  calls: Call[];
  out: () => string;
  err: () => string;
  controller: AbortController;
  killed: { pid: number; signal: NodeJS.Signals | 0 }[];
  spawned: { command: readonly string[]; logFile: string }[];
  execs: (readonly string[])[];
  setExec: (responder: ExecResponder) => void;
  served: ServeRequest[];
  opened: string[];
  stops: () => number;
}

export const json = (status: number, body?: unknown): Response =>
  new Response(body === undefined ? null : JSON.stringify(body), { status });

/** A local server's own token, as it appears in the `server-token` file. */
export const SERVER_TOKEN = "server_token_0123456789_0123456789_0123456789";

export const TOKEN = "mt_secret_machine_token_0123456789";

export const creds: Creds = {
  server: "https://cloud.test",
  environmentId: "env_abc" as Creds["environmentId"],
  environmentName: "box-1",
  accountLogin: "ada",
  machineToken: TOKEN,
  pairedAt: "2026-12-06T11:00:00.000Z",
};

export const saveCreds = (h: Harness, value: Creds = creds) => {
  mkdirSync(join(h.home, ".scuttle"), { recursive: true });
  writeFileSync(credsPath(h.deps), JSON.stringify(value));
};

export function makeHarness(responder: Responder, overrides: Partial<CliDeps> = {}): Harness {
  const home = mkdtempSync(join(tmpdir(), "scuttle-cli-test-"));
  const calls: Call[] = [];
  const controller = new AbortController();
  const out: string[] = [];
  const err: string[] = [];
  const killed: Harness["killed"] = [];
  const spawned: Harness["spawned"] = [];
  const served: ServeRequest[] = [];
  const opened: string[] = [];
  const execs: (readonly string[])[] = [];
  let execResponder: ExecResponder = () => ok();
  let stops = 0;
  const fakeFetch = async (
    input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> => {
    const headers = new Headers(init?.headers);
    const call: Call = {
      method: init?.method ?? "GET",
      url: String(input),
      authorization: headers.get("authorization"),
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    };

    calls.push(call);

    const result = responder(call);

    if (result instanceof Error) throw result;

    return result;
  };

  const deps: CliDeps = {
    fetch: fakeFetch as typeof fetch,
    env: {},
    homeDir: home,
    stdin: (async function* () {})(),
    stdout: (text) => void out.push(text),
    interactive: false,
    stderr: (text) => void err.push(text),
    sleep: async () => {},
    now: () => Date.parse("2026-12-06T12:00:00.000Z"),
    random: () => 0.5,
    hostname: "box-1",
    username: "ada",
    uid: 501,
    platform: "linux",
    arch: "x64",
    version: "9.9.9",
    selfCommand: ["/bin/scuttle"],
    signal: controller.signal,
    spawnDetached: (command, logFile) => {
      spawned.push({ command, logFile });

      return 4242;
    },
    kill: (pid, signal) => void killed.push({ pid, signal }),
    exec: async (command) => {
      execs.push(command);

      return execResponder(command);
    },
    cwd: join(home, "project"),
    webUiEmbedded: true,
    startServer: async (request) => {
      served.push(request);

      return {
        port: request.port || 50123,
        authToken: SERVER_TOKEN,
        stop: async () => void (stops += 1),
      };
    },
    openUrl: async (url) => {
      opened.push(url);

      return true;
    },
    ...overrides,
  };

  return {
    deps,
    home,
    calls,
    out: () => out.join(""),
    err: () => err.join(""),
    controller,
    killed,
    spawned,
    execs,
    setExec: (responder) => {
      execResponder = responder;
    },
    served,
    opened,
    stops: () => stops,
  };
}
