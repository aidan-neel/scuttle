import { expect, it } from "bun:test";
import type { ProviderSnapshot } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import { localizeSelection } from "../../src/services/environment/remote/localizeSelection.ts";
import { GPT_5_CODEX } from "../support/appRun.ts";

const selection = { ...GPT_5_CODEX, effort: "high" } as const;
const local: ProviderSnapshot = {
  id: ProviderId.make("codex-local"),
  kind: "codex",
  name: "Local Codex",
  enabled: true,
  status: "ready",
  binaryPath: "codex",
  launchArgs: "",
  checkedAt: "2026-12-01T00:00:00.000Z",
  models: [{ slug: selection.model, name: selection.model, efforts: ["high"] }],
};
const exact = { ...local, id: selection.providerId };

it("keeps an unlisted Claude model only on its saved ready account", () => {
  const saved = {
    ...selection,
    providerId: ProviderId.make("claude"),
    providerKind: "claude",
    model: "claude-sonnet-5-7",
  } as const;
  const account = { ...exact, id: saved.providerId, kind: saved.providerKind };
  expect(localizeSelection(saved, [account])).toEqual({ kind: "exact", selection: saved });
  expect(localizeSelection(saved, [{ ...account, id: ProviderId.make("other") }]).kind).toBe(
    "unavailable",
  );
});

it("prefers an exact provider and accepts an empty catalog only for the exact ID", () => {
  for (const provider of [exact, { ...exact, models: [] }]) {
    expect(localizeSelection(selection, [local, provider])).toEqual({ kind: "exact", selection });
  }
  expect(localizeSelection(selection, [{ ...local, models: [] }]).kind).toBe("unavailable");
});

it("preserves the model and effort and warns when a same-kind account replaces a foreign ID", () => {
  const result = localizeSelection(selection, [
    { ...exact, kind: "antigravity" },
    { ...local, id: ProviderId.make("off"), enabled: false },
    { ...local, id: ProviderId.make("signed-out"), status: "unauthenticated" },
    local,
  ]);
  expect(result).toEqual({
    kind: "localized",
    selection: { ...selection, providerId: local.id },
    warning: expect.stringContaining(local.id),
  });
});

it("lists enabled accounts when the exact account lacks the model and no alternative is ready", () => {
  const result = localizeSelection(selection, [
    { ...exact, models: [{ slug: "other", name: "Other", efforts: [] }] },
    { ...local, status: "probing" },
    { ...local, id: ProviderId.make("disabled-account"), enabled: false },
  ]);
  expect(result.kind).toBe("unavailable");
  if (result.kind !== "unavailable") throw new Error("Expected unavailable selection");
  expect(result.message).toContain(local.id);
  expect(result.message).toContain(selection.model);
  expect(result.message).not.toContain("disabled-account");
});
