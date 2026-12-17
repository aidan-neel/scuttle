import { describe, expect, test } from "bun:test";
import { ProviderId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { CreateProviderInstanceInput, ModelSelection, ProviderKind } from "../src/provider.ts";
import { ProviderUpdateMethod } from "../src/update.ts";

const decodeKind = Schema.decodeUnknownSync(ProviderKind);
const decodeUpdateMethod = Schema.decodeUnknownSync(ProviderUpdateMethod);

describe("provider contracts", () => {
  test("accepts Mistral Vibe as a built-in provider kind", () => {
    expect(ProviderKind.literals).toContain("mistral-vibe");
    expect(decodeKind("mistral-vibe")).toBe("mistral-vibe");
  });

  test("accepts uv as a provider update method", () => {
    expect(decodeUpdateMethod("uv")).toBe("uv");
  });

  test("Grok Build instances and model selections use the cursor wire ID", () => {
    const instance: CreateProviderInstanceInput = { kind: "cursor", name: "Grok Build" };
    const selection: ModelSelection = {
      providerId: ProviderId.make("cursor-work"),
      providerKind: "cursor",
      model: "grok-4.7",
    };

    expect(Schema.decodeUnknownSync(CreateProviderInstanceInput)(instance)).toEqual(instance);
    expect(Schema.decodeUnknownSync(ModelSelection)(selection)).toEqual(selection);
  });
});
