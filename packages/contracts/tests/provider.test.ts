import { describe, expect, test } from "bun:test";
import * as Schema from "effect/Schema";
import { ProviderKind } from "../src/provider.ts";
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
});
