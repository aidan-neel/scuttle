import { describe, expect, test } from "bun:test";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import {
  normalizePairingCode,
  PairingCode,
  strictParseOptions,
  SyncedSettings,
} from "../src/cloud.ts";
import { TelemetryBatch, telemetryModelLabel } from "../src/cloudTelemetry.ts";

const decodeBatch = (input: unknown) =>
  Schema.decodeUnknownExit(TelemetryBatch)(input, strictParseOptions);

const turn = {
  eventType: "turn_completed",
  installId: "0f8fad5b-d9cb-469f-a165-70867728950e",
  appVersion: "0.2.0",
  osPlatform: "darwin",
  isDesktop: true,
  timestamp: "2026-12-06T10:00:00.000Z",
  provider: "claude",
  model: "claude-opus-5-5",
  inputTokens: 10,
  outputTokens: 20,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  durationMs: 1200,
  costUsd: 0.01,
};

describe("normalizePairingCode", () => {
  test("accepts lower case, spaces and a missing dash", () => {
    expect(normalizePairingCode("abcd efgh")).toBe(PairingCode.make("ABCD-EFGH"));
    expect(normalizePairingCode("ABCDEFGH")).toBe(PairingCode.make("ABCD-EFGH"));
  });

  test("rejects ambiguous characters and wrong lengths", () => {
    expect(normalizePairingCode("ABCD-EFG0")).toBeNull();
    expect(normalizePairingCode("ABCD-EFGI")).toBeNull();
    expect(normalizePairingCode("ABC-EFGH")).toBeNull();
  });
});

describe("TelemetryBatch", () => {
  test("accepts an allow-listed turn event", () => {
    expect(Exit.isSuccess(decodeBatch({ events: [turn] }))).toBe(true);
  });

  test.each(["prompt", "userId", "email", "filePath", "ip"])(
    "rejects an event that carries %s",
    (key) => {
      expect(Exit.isFailure(decodeBatch({ events: [{ ...turn, [key]: "x" }] }))).toBe(true);
    },
  );

  test("rejects a model label that could explode metric cardinality", () => {
    expect(Exit.isFailure(decodeBatch({ events: [{ ...turn, model: "a b{c}" }] }))).toBe(true);
  });
});

describe("telemetryModelLabel", () => {
  test("keeps public model ids", () => {
    expect(telemetryModelLabel("claude-opus-5-5")).toBe("claude-opus-5-5");
    expect(telemetryModelLabel("GPT-6.2-sol")).toBe("gpt-6.2-sol");
    expect(telemetryModelLabel("o4-mini")).toBe("o4-mini");
  });

  test.each([
    "C:/Users/alice/models/x.gguf",
    "home/alice/models/q4.gguf",
    "alice@example.com",
    "ft:gpt-4o-mini-2024-07-18:acme-corp:secret-proj:9xYz",
    "acme-internal/llama-70b",
    "acme-secret-model",
  ])("maps %s to other", (model) => {
    expect(telemetryModelLabel(model)).toBe("other");
  });

  test("the strict schema rejects a path or an email as a label", () => {
    for (const model of ["home/alice/x.gguf", "alice@example.com", "ft:gpt:acme"]) {
      expect(Exit.isFailure(decodeBatch({ events: [{ ...turn, model }] }))).toBe(true);
    }
  });
});

describe("SyncedSettings", () => {
  test("rejects a key outside the allow-list, such as an API key", () => {
    const decoded = Schema.decodeUnknownExit(SyncedSettings)(
      { theme: "nord", anthropicApiKey: "sk-ant-123" },
      strictParseOptions,
    );

    expect(Exit.isFailure(decoded)).toBe(true);
  });
});
