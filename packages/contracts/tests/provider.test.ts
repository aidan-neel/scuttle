import { expect, test } from "bun:test";
import { ProviderId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { CreateProviderInstanceInput, ModelSelection } from "../src/provider.ts";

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
