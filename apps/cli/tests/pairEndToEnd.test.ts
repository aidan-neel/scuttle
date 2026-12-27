import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EnvironmentList, PairApproveResponse } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { type ConnectStub, startConnectStub } from "./connectStub.ts";
import { expectMode } from "./fileMode.ts";
import pkg from "../package.json" with { type: "json" };
import { Creds } from "../src/creds.ts";

const CODE_PATTERN = /\b[2-9A-HJKMNP-TV-Z]{4}-[2-9A-HJKMNP-TV-Z]{4}\b/;

let connect: ConnectStub;
let binary: string;
let home: string;

beforeAll(async () => {
  connect = startConnectStub();
  const dir = mkdtempSync(join(tmpdir(), "scuttle-pair-e2e-"));
  binary = join(dir, "scuttle");
  home = join(dir, "home");
  const built = await Bun.build({
    entrypoints: [join(import.meta.dirname, "..", "src", "main.ts")],
    minify: true,
    define: { __SCUTTLE_VERSION__: JSON.stringify(pkg.version) },
    compile: { outfile: binary },
  });
  if (!built.success) throw new Error("Compiling the scuttle binary failed.");
});

afterAll(async () => {
  await connect.stop();
});

const run = (args: ReadonlyArray<string>) =>
  Bun.spawn([binary, ...args], {
    env: { PATH: process.env.PATH ?? "", HOME: home, USERPROFILE: home, SCUTTLE_HOME: home },
    stdout: "pipe",
    stderr: "pipe",
  });

const readText = (stream: ReturnType<typeof run>["stdout"]) => {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let text = "";
  const until = async (pattern: RegExp | null) => {
    while (pattern === null || !pattern.test(text)) {
      const { done, value } = await reader.read();
      if (done) {
        if (pattern === null) return text;
        throw new Error(`The CLI exited before printing ${pattern}. Output so far:\n${text}`);
      }
      text += decoder.decode(value);
    }

    return text;
  };

  return until;
};

test("the compiled binary pairs, reports status, and unpairs against a Connect stub", async () => {
  const { sessionToken } = connect.signIn("ada");
  const pair = run(["pair", "--server", connect.url, "--name", "e2e-box", "--no-service"]);
  const readStdout = readText(pair.stdout);
  const printed = await readStdout(CODE_PATTERN);
  const code = CODE_PATTERN.exec(printed)?.[0] ?? "";

  const approved = await connect.json(PairApproveResponse, "/v1/environments/pair/approve", {
    body: { code },
    token: sessionToken,
  });
  expect(approved.status).toBe(200);

  const stdout = await readStdout(null);
  const stderr = await new Response(pair.stderr).text();
  expect(await pair.exited).toBe(0);

  const output = `${stdout}${stderr}`;
  expect(output).toContain(`✓ Paired "e2e-box" as ${approved.body.environment.id}`);

  const credsFile = join(home, "cloud.json");
  expectMode(credsFile, 0o600);
  const creds = Schema.decodeUnknownSync(Creds)(JSON.parse(readFileSync(credsFile, "utf8")));
  expect(creds.machineToken.startsWith("scm_")).toBe(true);
  expect(output).not.toContain(creds.machineToken);

  const listed = await connect.json(EnvironmentList, "/v1/environments", { token: sessionToken });
  expect(listed.body.environments.map((env) => [env.name, env.status])).toEqual([
    ["e2e-box", "online"],
  ]);

  const status = run(["status"]);
  const statusOutput = await new Response(status.stdout).text();
  expect(await status.exited).toBe(0);
  expect(statusOutput).toContain("Online");
  expect(statusOutput).not.toContain(creds.machineToken);

  const unpair = run(["unpair"]);
  expect(await unpair.exited).toBe(0);
  expect(existsSync(credsFile)).toBe(false);

  const after = await connect.json(EnvironmentList, "/v1/environments", { token: sessionToken });
  expect(after.body.environments).toEqual([]);

  const revoked = await connect.call(`/v1/environments/${approved.body.environment.id}/heartbeat`, {
    body: {},
    token: creds.machineToken,
  });
  expect(revoked.status).toBe(401);
}, 60_000);
