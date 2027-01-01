import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { HAS_FILE_MODES } from "./fileMode.ts";

import { loginUrl, readServerToken } from "@scuttle/server/serverToken";

import pkg from "../package.json" with { type: "json" };
import {
  compileIsolatedBinary,
  type IsolatedBinary,
  SKILL_FILES,
  WEB_FILES,
} from "./compiledBinary.ts";

// On Windows `kill` ends a process at once, so the server never sees a signal to stop on.
const CAN_SIGNAL = process.platform !== "win32";

let binary: IsolatedBinary;

beforeAll(async () => {
  binary = await compileIsolatedBinary();
}, 60_000);

afterAll(() => binary.cleanup());

interface Served {
  child: Bun.Subprocess<"ignore", "pipe", "pipe">;
  url: string;
  output: () => Promise<{ stdout: string; stderr: string }>;
}

async function startServe(argv: string[]): Promise<Served> {
  const child = Bun.spawn([binary.bin, "serve", ...argv], {
    cwd: binary.cwd,
    env: binary.env,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const reader = child.stdout.getReader();
  const decoder = new TextDecoder();
  let stdout = "";

  while (!stdout.includes("Press Ctrl-C to stop.")) {
    const { done, value } = await reader.read();

    if (done) throw new Error(`serve exited early:\n${stdout}`);

    stdout += decoder.decode(value, { stream: true });
  }

  const url = /Scuttle is running at (\S+)/.exec(stdout)?.[1] ?? "";

  return {
    child,
    url,
    output: async () => {
      for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
        stdout += decoder.decode(chunk.value, { stream: true });
      }

      return { stdout, stderr: await new Response(child.stderr).text() };
    },
  };
}

const rpcPing = (url: string, headers: Record<string, string>) =>
  new Promise<unknown>((resolve, reject) => {
    const socket = new WebSocket(`${url.replace("http", "ws")}/ws`, { headers });
    const timer = setTimeout(() => reject(new Error("no RPC reply on /ws")), 5_000);

    socket.onopen = () => socket.send(JSON.stringify({ kind: "ping", id: "ping-1" }));
    socket.onerror = () => reject(new Error("WebSocket error"));
    socket.onmessage = (event) => {
      const message: unknown = JSON.parse(String(event.data));

      if (typeof message !== "object" || message === null || !("id" in message)) return;

      clearTimeout(timer);
      socket.close();
      resolve(message);
    };
  });

describe("scuttle serve from the compiled binary, alone in an empty directory", () => {
  test("serves the embedded app, the API and the RPC socket, then stops on SIGTERM", async () => {
    const stateDir = join(binary.home, "state");
    const served = await startServe(["--port", "0", "--state-dir", stateDir]);

    try {
      expect(served.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);

      const token = readServerToken(stateDir) ?? "";
      const headers = { authorization: `Bearer ${token}` };

      expect((await fetch(`${served.url}/`)).status).toBe(401);
      expect((await fetch(`${served.url}/api/health`)).status).toBe(401);

      const login = await fetch(loginUrl(served.url, token), { redirect: "manual" });
      const cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";

      expect(login.status).toBe(303);

      const index = await fetch(`${served.url}/`, { headers: { cookie } });

      expect(index.status).toBe(200);
      expect(index.headers.get("content-type")).toBe("text/html; charset=utf-8");
      expect(index.headers.get("cache-control")).toBe("no-cache");
      expect(await index.text()).toBe(WEB_FILES["index.html"]);

      const deepLink = await fetch(`${served.url}/threads/some-thread`, { headers: { cookie } });

      expect(deepLink.status).toBe(200);
      expect(await deepLink.text()).toBe(WEB_FILES["index.html"]);

      for (const [path, type] of [
        ["assets/app-Ab12Cd.js", "text/javascript"],
        ["assets/app-Ab12Cd.css", "text/css"],
        ["assets/font-Ef34Gh.woff2", "font/woff2"],
      ] as const) {
        const asset = await fetch(`${served.url}/${path}`);

        expect(asset.status).toBe(200);
        expect(asset.headers.get("content-type")).toStartWith(type);
        expect(asset.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
        expect(await asset.text()).toBe(WEB_FILES[path]);
      }

      const health = await fetch(`${served.url}/api/health`, { headers });

      expect(health.status).toBe(200);
      expect(await health.json()).toMatchObject({
        status: "ok",
        version: pkg.version,
        databaseReady: true,
      });
      expect(
        await (await fetch(`${served.url}/api/speech/status`, { headers })).json(),
      ).toMatchObject({
        supported: false,
      });
      expect((await fetch(`${served.url}/api/no-such-route`, { headers })).status).toBe(404);
      expect(await rpcPing(served.url, headers)).toMatchObject({ kind: "pong", id: "ping-1" });
      expect(existsSync(join(stateDir, "state.sqlite"))).toBe(true);

      const skills = join(stateDir, "embedded-astack", "skills");

      expect(readFileSync(join(skills, "demo/SKILL.md"), "utf8")).toBe(
        SKILL_FILES["demo/SKILL.md"],
      );
      if (HAS_FILE_MODES) {
        expect(statSync(join(skills, "demo/scripts/run.sh")).mode & 0o111).not.toBe(0);
      }
      expect(await (await fetch(`${served.url}/api/skills`, { headers })).json()).toContainEqual(
        expect.objectContaining({ id: "demo", description: "A demo skill." }),
      );
    } finally {
      served.child.kill("SIGTERM");
    }

    const exitCode = await served.child.exited;
    if (!CAN_SIGNAL) return;

    expect(exitCode).toBe(0);

    const { stdout, stderr } = await served.output();

    expect(stdout).toEndWith("Stopping Scuttle...\nStopped.\n");
    expect(stderr).toBe("");
  }, 30_000);

  test.skipIf(!CAN_SIGNAL)(
    "stops cleanly on SIGINT",
    async () => {
      const served = await startServe(["--port", "0", "--state-dir", join(binary.home, "sigint")]);

      served.child.kill("SIGINT");

      expect(await served.child.exited).toBe(0);
      expect((await served.output()).stdout).toEndWith("Stopped.\n");
    },
    30_000,
  );

  test("exits 1 with a hint when the port is taken", async () => {
    const taken = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });

    try {
      const result = Bun.spawnSync(
        [binary.bin, "serve", "--port", String(taken.port), "--state-dir", "taken"],
        { cwd: binary.cwd, env: binary.env },
      );

      expect(result.exitCode).toBe(1);
      expect(result.stderr.toString()).toContain(
        `Port ${taken.port} on 127.0.0.1 is already in use.`,
      );
    } finally {
      await taken.stop(true);
    }
  }, 30_000);
});
