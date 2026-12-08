import { describe, expect, it } from "bun:test";
import {
  createLineSplitter,
  createLogBuffer,
  MAX_LOG_LINES,
  parseLocalUrl,
  pushLogLine,
  stripAnsi,
  tailLogLines,
} from "../../../src/services/devServers/devServerOutput.ts";
import {
  deriveName,
  findPortOwner,
  findReusable,
  matchesSpec,
  normalizeCommand,
} from "../../../src/services/devServers/devServerRegistry.ts";

describe("parseLocalUrl", () => {
  const cases: ReadonlyArray<readonly [string, string, number]> = [
    ["vite", "  ➜  Local:   http://localhost:5173/", 5173],
    ["next", " - Local:        http://localhost:3000", 3000],
    ["bun", "Server running at http://0.0.0.0:3001", 3001],
    ["flask", " * Running on http://127.0.0.1:5000", 5000],
    ["uvicorn", "INFO: Uvicorn running on http://[::1]:8000 (Press CTRL+C to quit)", 8000],
    ["axum", "listening on http://[::]:4000", 4000],
  ];

  for (const [name, line, port] of cases) {
    it(`normalizes the ${name} banner to 127.0.0.1:${port}`, () => {
      expect(parseLocalUrl(line)).toEqual({ port, url: `http://127.0.0.1:${port}` });
    });
  }

  it("keeps the https scheme", () => {
    expect(parseLocalUrl("https://localhost:8443/")?.url).toBe("https://127.0.0.1:8443");
  });

  it("ignores network urls and out-of-range ports", () => {
    expect(parseLocalUrl("Network: http://192.168.1.4:5173")).toBeNull();
    expect(parseLocalUrl("http://localhost:99999")).toBeNull();
  });
});

describe("stripAnsi and line splitting", () => {
  it("removes color and cursor codes", () => {
    expect(stripAnsi("\u001B[32mLocal:\u001B[0m \u001B[1mhttp://localhost:1\u001B[22m")).toBe(
      "Local: http://localhost:1",
    );
  });

  it("joins chunks into whole lines and flushes the tail", () => {
    const seen: string[] = [];
    const splitter = createLineSplitter((line) => seen.push(line));
    splitter.push("hel");
    splitter.push("lo\r\nwor");
    expect(seen).toEqual(["hello"]);
    splitter.flush();
    expect(seen).toEqual(["hello", "wor"]);
  });
});

describe("log buffer", () => {
  it("drops the oldest lines past the line cap and flags truncation", () => {
    const buffer = createLogBuffer();
    for (let i = 0; i < MAX_LOG_LINES + 10; i += 1) {
      pushLogLine(buffer, { stream: "stdout", text: `line ${i}`, at: "t" });
    }
    expect(buffer.lines).toHaveLength(MAX_LOG_LINES);
    expect(buffer.lines[0]?.text).toBe("line 10");
    expect(buffer.truncated).toBe(true);
  });

  it("drops lines past the byte cap", () => {
    const buffer = createLogBuffer();
    for (let i = 0; i < 100; i += 1) {
      pushLogLine(buffer, { stream: "stderr", text: "x".repeat(3_000), at: "t" });
    }
    expect(buffer.lines.length).toBeLessThan(50);
    expect(buffer.truncated).toBe(true);
  });

  it("marks a tail shorter than the buffer as truncated", () => {
    const buffer = createLogBuffer();
    for (let i = 0; i < 5; i += 1) pushLogLine(buffer, { stream: "stdout", text: `${i}`, at: "t" });
    expect(tailLogLines(buffer, undefined).truncated).toBe(false);
    expect(tailLogLines(buffer, 2).lines.map((l) => l.text)).toEqual(["3", "4"]);
    expect(tailLogLines(buffer, 2).truncated).toBe(true);
  });
});

describe("dedupe keys", () => {
  it("derives a short name from the command", () => {
    expect(deriveName("bun run dev")).toBe("dev");
    expect(deriveName("PORT=3000 npm run start:web")).toBe("start-web");
    expect(deriveName("node ./scripts/serve.js --watch")).toBe("serve.js");
    expect(deriveName("cargo run")).toBe("cargo");
  });

  it("collapses whitespace in commands", () => {
    expect(normalizeCommand("  bun   run  dev ")).toBe("bun run dev");
  });

  const base = { cwd: "/p", port: null, name: "dev", command: "bun run dev" };

  it("matches on name or command in the same directory only", () => {
    expect(matchesSpec(base, { ...base, command: "npm run dev" })).toBe(true);
    expect(matchesSpec(base, { ...base, name: "Other", command: "bun  run dev" })).toBe(true);
    expect(matchesSpec(base, { ...base, name: "web", command: "npm start" })).toBe(false);
    expect(matchesSpec(base, { ...base, cwd: "/q" })).toBe(false);
  });

  it("matches on the requested port and rejects a different explicit port", () => {
    const withPort = { ...base, port: 3000 };
    expect(matchesSpec(withPort, { ...base, port: 3000, name: "x", command: "y" })).toBe(true);
    expect(matchesSpec(withPort, { ...base, port: 3001 })).toBe(false);
  });

  it("finds a reusable candidate and a port owner", () => {
    const candidates = [{ id: "a", ...base, port: 3000 }];
    expect(findReusable(candidates, { ...base, port: 3000 })?.id).toBe("a");
    expect(findReusable(candidates, { ...base, cwd: "/z" })).toBeNull();
    expect(findPortOwner([{ port: 5173 }, { port: null }], 5173)).toEqual({ port: 5173 });
  });
});
