import { afterEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { createDesktopLogger, redactText, sanitizeLogDetail } from "../src/bun/desktopLog.ts";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    NodeFS.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

const logDir = () => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-desktop-log-"));
  tempDirs.push(dir);
  return NodePath.join(dir, "logs");
};

const readEntries = (dir: string, name = "desktop-main.log") =>
  NodeFS.readFileSync(NodePath.join(dir, name), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as Record<string, unknown>);

describe("desktop main log", () => {
  it("writes one JSON line per event with the serialized error", () => {
    const dir = logDir();
    const logger = createDesktopLogger({
      logDir: dir,
      now: () => new Date("2026-12-07T00:00:00Z"),
    });

    logger.log("error", "uncaught-exception", new TypeError("boom"));
    logger.log("info", "quit-requested");

    const [crash, quit] = readEntries(dir);
    expect(crash).toMatchObject({
      ts: "2026-12-07T00:00:00.000Z",
      level: "error",
      event: "uncaught-exception",
      detail: { name: "TypeError", message: "boom" },
    });
    expect(String((crash!.detail as { stack: string }).stack)).toContain("TypeError: boom");
    expect(quit).toEqual({
      ts: "2026-12-07T00:00:00.000Z",
      level: "info",
      event: "quit-requested",
    });
  });

  it("rotates at the size limit so the log stays bounded", () => {
    const dir = logDir();
    const logger = createDesktopLogger({ logDir: dir, maxBytes: 400 });

    for (let index = 0; index < 20; index += 1) logger.log("info", "tick", { index });

    expect(NodeFS.statSync(NodePath.join(dir, "desktop-main.log")).size).toBeLessThanOrEqual(400);
    expect(NodeFS.statSync(NodePath.join(dir, "desktop-main.1.log")).size).toBeLessThanOrEqual(400);
    expect(readEntries(dir).at(-1)).toMatchObject({ detail: { index: 19 } });
  });

  it("keeps writing when the detail cannot be serialized", () => {
    const dir = logDir();

    createDesktopLogger({ logDir: dir }).log("warn", "odd", { count: 1n });

    expect(readEntries(dir)[0]).toMatchObject({ event: "odd", detail: "[unserializable]" });
  });
});

describe("log redaction", () => {
  it("redacts secret-looking keys and token values", () => {
    expect(
      sanitizeLogDetail({
        authorization: "Bearer abc",
        nested: { apiKey: "k", note: "url https://x.dev/cb?code=abc123&state=1" },
        message: "used sk-ant-0123456789abcdef and ghp_0123456789abcdefABC",
      }),
    ).toEqual({
      authorization: "[redacted]",
      nested: { apiKey: "[redacted]", note: "url https://x.dev/cb?code=[redacted]&state=1" },
      message: "used sk-[redacted] and ghp_[redacted]",
    });
    expect(redactText("Authorization: Bearer eyJhbGciOi.x.y")).toBe(
      "Authorization: Bearer [redacted]",
    );
  });

  it("bounds long text and deep or circular detail", () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;

    expect(redactText("x".repeat(5_000))).toEndWith("… (1000 more chars)");
    expect(JSON.stringify(sanitizeLogDetail(circular))).toContain("[nested]");
  });
});
