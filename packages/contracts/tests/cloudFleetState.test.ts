import { describe, expect, test } from "bun:test";
import * as Schema from "effect/Schema";
import { strictParseOptions } from "../src/cloud.ts";
import {
  SwapCloudEnvironmentRequest,
  UpdateCloudAgentRequest,
  UpdateCloudThreadRequest,
} from "../src/cloudFleetState.ts";

const decodeStrict = <A>(schema: Schema.Decoder<A>, input: unknown) =>
  Schema.decodeUnknownExit(schema)(input, strictParseOptions);

describe("UpdateCloudThreadRequest", () => {
  test("accepts a subset of metadata fields and null timestamps", () => {
    expect(decodeStrict(UpdateCloudThreadRequest, { title: "Renamed", settledAt: null })._tag).toBe(
      "Success",
    );
  });

  test("rejects an empty update, unknown keys and out-of-range values", () => {
    expect(decodeStrict(UpdateCloudThreadRequest, {})._tag).toBe("Failure");
    expect(decodeStrict(UpdateCloudThreadRequest, { title: "" })._tag).toBe("Failure");
    expect(decodeStrict(UpdateCloudThreadRequest, { title: "x".repeat(501) })._tag).toBe("Failure");
    expect(decodeStrict(UpdateCloudThreadRequest, { extra: true })._tag).toBe("Failure");
    expect(decodeStrict(UpdateCloudThreadRequest, { pinnedAt: "yesterday" })._tag).toBe("Failure");
  });
});

describe("UpdateCloudAgentRequest", () => {
  test("accepts agent metadata fields", () => {
    expect(
      decodeStrict(UpdateCloudAgentRequest, {
        name: "Ada",
        purpose: "",
        pinned: true,
        needsAttention: false,
      })._tag,
    ).toBe("Success");
  });

  test("rejects an empty update, unknown keys and out-of-range values", () => {
    expect(decodeStrict(UpdateCloudAgentRequest, {})._tag).toBe("Failure");
    expect(decodeStrict(UpdateCloudAgentRequest, { name: "" })._tag).toBe("Failure");
    expect(decodeStrict(UpdateCloudAgentRequest, { purpose: "x".repeat(4097) })._tag).toBe(
      "Failure",
    );
    expect(decodeStrict(UpdateCloudAgentRequest, { extra: true })._tag).toBe("Failure");
  });
});

describe("SwapCloudEnvironmentRequest", () => {
  test("accepts optional project and summary fields", () => {
    expect(
      decodeStrict(SwapCloudEnvironmentRequest, {
        targetEnvironmentId: null,
        targetCloudProjectId: "github:example/project",
        targetProjectName: "",
        summary: "Moved",
      })._tag,
    ).toBe("Success");
  });
});
