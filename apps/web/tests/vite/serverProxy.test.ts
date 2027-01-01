import { afterEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { createServer, type ViteDevServer } from "vite";
import { publishServerToken } from "../../../server/src/auth/serverToken.ts";
import { devDataDir, serverProxy } from "../../vite/serverProxy.ts";

const TOKEN = "t".repeat(43);
const cleanup: Array<() => unknown> = [];
afterEach(async () => {
  while (cleanup.length > 0) await cleanup.pop()?.();
});

/** A dev server in front of an API that repeats the headers it received. */
const start = async () => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-proxy-"));
  cleanup.push(() => NodeFS.rmSync(dir, { recursive: true, force: true }));
  publishServerToken(dir, TOKEN);
  const api = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: ({ headers }) =>
      Response.json({
        authorization: headers.get("authorization"),
        origin: headers.get("origin"),
        host: headers.get("host"),
      }),
  });
  cleanup.push(() => api.stop(true));
  const target = `http://127.0.0.1:${api.port}`;
  const vite: ViteDevServer = await createServer({
    root: dir,
    configFile: false,
    logLevel: "silent",
    server: {
      host: "127.0.0.1",
      port: 0,
      allowedHosts: true,
      proxy: { "/api": serverProxy(target, dir) },
    },
  });
  cleanup.push(() => vite.close());
  await vite.listen();
  const page = vite.resolvedUrls?.local[0]?.replace(/\/$/, "") ?? "";
  return { target, page };
};

const call = async (page: string, headers: Record<string, string>) =>
  (await fetch(`${page}/api/threads`, { headers })).json();

describe("dev server proxy", () => {
  it("signs the page's own calls and presents them as the server's origin", async () => {
    const { page, target } = await start();
    expect(await call(page, { origin: page })).toEqual({
      authorization: `Bearer ${TOKEN}`,
      origin: target,
      host: new URL(target).host,
    });
  });

  it("passes another site's origin on, so the server refuses it", async () => {
    const { page } = await start();
    expect(await call(page, { origin: "https://evil.example" })).toMatchObject({
      origin: "https://evil.example",
    });
  });

  it("does not sign a call that came through a rebound name", async () => {
    const { page } = await start();
    expect(await call(page, { host: "evil.example" })).toMatchObject({ authorization: null });
  });
});

it("finds the token in the folder the dev server uses", () => {
  expect(devDataDir({ SCUTTLE_DATA_DIR: "/a", SCUTTLE_DB_PATH: "/b/state.sqlite" })).toBe("/a");
  expect(devDataDir({ SCUTTLE_DB_PATH: "/b/state.sqlite" })).toBe("/b");
  expect(devDataDir({})).toEndWith("apps/server/.scuttle");
});
