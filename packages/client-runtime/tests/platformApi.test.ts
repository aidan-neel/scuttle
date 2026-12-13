import { afterEach, describe, expect, it } from "bun:test";
import { createScuttlePlatformApi } from "../src/platformApi.ts";

const realFetch = globalThis.fetch;

const jsonResponse = (payload: unknown) =>
  new Response(JSON.stringify(payload), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

const stubFetch = (payload: unknown) => {
  globalThis.fetch = Object.assign(async () => jsonResponse(payload), {
    preconnect: realFetch.preconnect,
  });
};

describe("lazy platform API decoders", () => {
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it("decodes valid payloads on first use", async () => {
    stubFetch([]);
    const api = createScuttlePlatformApi("http://127.0.0.1:4310");

    await expect(api.listPreviewTabs()).resolves.toEqual([]);
    await expect(api.listMcpServers()).resolves.toEqual([]);
    await expect(api.listProjectWorktrees("project-1")).resolves.toEqual([]);
  });

  it("rejects a payload that does not match the schema", async () => {
    stubFetch([{ id: 1 }]);
    const api = createScuttlePlatformApi("http://127.0.0.1:4310");

    await expect(api.listPreviewTabs()).rejects.toThrow();
  });
});
