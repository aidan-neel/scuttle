import { afterEach, expect, test } from "bun:test";
import * as FS from "node:fs";
import * as OS from "node:os";
import * as Path from "node:path";
import { lockDesktopDatabase, publishDesktopEndpoint } from "../src/desktopEndpoint.ts";
import { removeDir } from "./support/removeDir.ts";

const dir = FS.mkdtempSync(Path.join(OS.tmpdir(), "scuttle-endpoint-"));
const path = Path.join(dir, "endpoint.json");
const dbPath = Path.join(dir, "state.sqlite");

afterEach(() => removeDir(dir));

test("only one desktop process can acquire the database before Connect starts", () => {
  const release = lockDesktopDatabase(dbPath);
  expect(() => lockDesktopDatabase(dbPath)).toThrow("another Scuttle server");
  release();
  lockDesktopDatabase(dbPath)();
});

test("the endpoint records the bound port and shutdown only removes its own instance", () => {
  const endpoint = {
    url: "http://127.0.0.1:54123",
    version: "1",
    dbPath,
    instance: crypto.randomUUID(),
    token: "server-token",
  };
  const withdraw = publishDesktopEndpoint(path, endpoint);
  expect(JSON.parse(FS.readFileSync(path, "utf8"))).toEqual({ ...endpoint, pid: process.pid });
  expect(FS.readdirSync(dir)).toEqual(["endpoint.json"]);

  const next = publishDesktopEndpoint(path, { ...endpoint, instance: crypto.randomUUID() });
  withdraw();
  expect(FS.existsSync(path)).toBe(true);
  next();
  expect(FS.existsSync(path)).toBe(false);
});
