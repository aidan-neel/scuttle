import { describe, expect, test } from "bun:test";
import * as Schema from "effect/Schema";
import { Agent, CreateAgentInput } from "../src/agent.ts";

const FIELDS = {
  id: "agent-1",
  projectId: "project-1",
  projectName: "No project",
  projectPath: "/scratch",
  name: "Scuttle",
  purpose: "",
  primaryThreadId: "thread-1",
  runtime: "local",
  modelSelection: { providerId: "claude", providerKind: "claude", model: "claude-opus-5-5" },
  modelStack: {},
  instructionsMd: "",
  pinned: true,
  needsAttention: false,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};
const decode = Schema.decodeUnknownSync(Agent);

describe("Agent", () => {
  test("reads the built-in agent of a linked machine on an older release as an orchestrator", () => {
    const agent = decode({ ...FIELDS, isDefault: true });

    expect(agent.kind).toBe("orchestrator");
    expect(agent).not.toHaveProperty("isDefault");
  });

  test("reads any other agent from an older release as a project agent", () => {
    expect(decode({ ...FIELDS, isDefault: false }).kind).toBe("lead");
    expect(decode(FIELDS).kind).toBe("lead");
  });

  test("trusts the stored type over the older flag, and sends only the type", () => {
    const agent = decode({ ...FIELDS, kind: "lead", isDefault: true });

    expect(agent.kind).toBe("lead");
    expect(Schema.encodeSync(Agent)(agent)).not.toHaveProperty("isDefault");
  });

  test("rejects a type it doesn't know", () => {
    expect(() => decode({ ...FIELDS, kind: "admin" })).toThrow();
    expect(() => Schema.decodeUnknownSync(CreateAgentInput)({ kind: "admin" })).toThrow();
  });

  test("accepts a create request id only when it is 1 to 200 characters", () => {
    const decodeInput = Schema.decodeUnknownSync(CreateAgentInput);

    expect(decodeInput({ name: "Editor", requestId: "draft-1" }).requestId).toBe("draft-1");
    expect(() => decodeInput({ name: "Editor", requestId: "" })).toThrow();
    expect(() => decodeInput({ name: "Editor", requestId: "x".repeat(201) })).toThrow();
  });
});
