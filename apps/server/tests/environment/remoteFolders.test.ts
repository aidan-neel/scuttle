import { expect, it } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { homedir } from "node:os";
import { bId, twoServerHarness } from "./twoServerHarness.ts";

it("lists folders on the linked machine over Connect without forwarding machine or file options", async () => {
  await using harness = await twoServerHarness();
  const { a, bPath, relay } = harness;
  const root = join(dirname(bPath), "Projects & files");
  mkdirSync(join(root, "Repo", ".git"), { recursive: true });
  mkdirSync(join(root, ".hidden"));
  writeFileSync(join(root, "file"), "");
  const url = `${a.url}/api/fs/list?environmentId=${bId}`;
  expect((await fetch(url, { headers: { origin: "https://untrusted.test" } })).status).toBe(403);
  expect(
    (await fetch(`${a.url}/api/environments/${bId}/proxy/api/fs/list?environmentId=other`)).status,
  ).toBe(403);
  expect((await fetch(`${a.url}/api/fs/list?environmentId=unknown`)).status).toBe(400);
  expect((await fetch(url + "&path=relative")).status).toBe(400);
  expect(relay.calls).toEqual([]);
  expect(await (await fetch(url)).json()).toMatchObject({ path: homedir() });
  expect(relay.calls.at(-1)).toBe("GET /api/fs/list");
  const path = new URLSearchParams({ path: root });
  expect(await (await fetch(`${url}&includeFiles=1&${path}`)).json()).toEqual({
    path: root,
    parentPath: dirname(root),
    entries: [{ name: "Repo", path: join(root, "Repo"), isGitRepo: true }],
  });
  expect(relay.calls.at(-1)).toBe(`GET /api/fs/list?${path}`);
  expect(await (await fetch(url + "&path=~")).json()).toMatchObject({ path: homedir() });
  expect(relay.calls.at(-1)).toBe("GET /api/fs/list?path=%7E");
  expect(
    await (await fetch(url + "&path=" + encodeURIComponent(join(root, "missing")))).json(),
  ).toEqual({ error: "Folder not found." });
}, 15000);

it("preserves Windows paths and translates remote failures without falling back to local folders", async () => {
  await using harness = await twoServerHarness();
  const { a, relay } = harness;
  const path = "D:\\Apps & Tools\\Code";
  const listing = { path, parentPath: "D:\\Apps & Tools", entries: [] };
  let result = () => Response.json(listing);
  const query = new URLSearchParams({ path });
  relay.intercept((call, phase) =>
    phase === "request" && call === `GET /api/fs/list?${query}` ? result() : undefined,
  );
  const list = () => fetch(`${a.url}/api/fs/list?environmentId=${bId}&${query}`);
  expect(await (await list()).json()).toEqual(listing);
  const project = await fetch(`${a.url}/api/projects`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ path, environmentId: bId }),
  });
  expect(await project.json()).toMatchObject({ path, name: "Code", environment: { id: bId } });
  for (const [status, error] of [
    [403, "Permission denied."],
    [404, "Update Scuttle on the remote machine."],
    [200, "Update Scuttle on the remote machine."],
    [503, "Machine offline."],
  ] as const) {
    result = () => Response.json({}, { status });
    const response = await list();
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error });
  }
}, 15000);
