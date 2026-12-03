import { afterEach, beforeEach, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { createServerLogWriter } from "../src/bun/serverLog.ts";
import { spawnManagedScuttleServer } from "../src/bun/serverProcess.ts";

let userDataDir: string;
let logDir: string;
let logPath: string;
let archivePath: string;

beforeEach(() => {
  userDataDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-server-log-"));
  logDir = NodePath.join(userDataDir, "logs");
  logPath = NodePath.join(logDir, "server.log");
  archivePath = NodePath.join(logDir, "server.1.log");
});

afterEach(() => {
  NodeFS.rmSync(userDataDir, { recursive: true, force: true });
});

it("creates the log directory and preserves consecutive chunks", () => {
  const write = createServerLogWriter(logDir);
  const bytes = Buffer.from("ready ☀\nlistening\n");

  write(bytes.subarray(0, 7));
  write(bytes.subarray(7));

  expect(NodeFS.readFileSync(logPath)).toEqual(bytes);
});

it("rotates an existing log at the byte limit and replaces the previous archive", () => {
  createServerLogWriter(logDir, 8)(Buffer.from("ééé\n"));
  const write = createServerLogWriter(logDir, 8);

  write(Buffer.from("\n"));
  expect(NodeFS.existsSync(archivePath)).toBe(false);

  write(Buffer.from("next\n"));
  expect(NodeFS.readFileSync(archivePath, "utf8")).toBe("ééé\n\n");

  write(Buffer.from("long output\n"));
  expect(NodeFS.readFileSync(archivePath, "utf8")).toBe("next\n");
  expect(NodeFS.readFileSync(logPath, "utf8")).toBe(" output\n");
  expect(NodeFS.readdirSync(logDir).sort()).toEqual(["server.1.log", "server.log"]);
});

it("drops writes while the log directory is unwritable and resumes when it is available", () => {
  NodeFS.writeFileSync(logDir, "blocked");
  const write = createServerLogWriter(logDir);

  expect(() => write(Buffer.from("discarded\n"))).not.toThrow();
  expect(NodeFS.readFileSync(logDir, "utf8")).toBe("blocked");

  NodeFS.unlinkSync(logDir);
  write(Buffer.from("recovered\n"));
  expect(NodeFS.readFileSync(logPath, "utf8")).toBe("recovered\n");
});

it("persists startup stderr and includes it in the startup error", async () => {
  await expect(
    spawnManagedScuttleServer({
      cmd: [process.execPath, "-e", 'process.stderr.write("startup failed\\n"); process.exit(1)'],
      label: "test server",
      logDir,
    }),
  ).rejects.toThrow("Failed to start test server: startup failed");

  expect(NodeFS.readFileSync(logPath, "utf8")).toBe("startup failed\n");
});
