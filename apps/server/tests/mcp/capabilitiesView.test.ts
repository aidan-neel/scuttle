import { describe, expect, it } from "bun:test";
import { ProviderSnapshot } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import {
  buildCapabilitiesProviders,
  DEFAULT_MODEL_CAP,
  listHiddenProviders,
} from "../../src/mcp/capabilitiesView.ts";

const decodeSnapshot = Schema.decodeUnknownSync(ProviderSnapshot);

const models = (prefix: string, count: number) =>
  Array.from({ length: count }, (_, i) => ({
    slug: `${prefix}-${i}`,
    name: `${prefix.toUpperCase()} Model ${i}`,
    efforts: ["medium"],
  }));

const opencode = decodeSnapshot({
  id: "opencode",
  kind: "opencode",
  name: "OpenCode",
  enabled: true,
  status: "ready",
  binaryPath: "/usr/local/bin/opencode",
  resolvedPath: "/home/me/.bun/bin/opencode",
  launchArgs: "--verbose",
  homePath: "/home/me/.opencode",
  shadowHomePath: "/home/me/.scuttle/shadow/opencode",
  env: { OPENCODE_API_KEY: "secret" },
  defaultModel: "oc-30",
  models: [...models("oc", 40), { slug: "anthropic/claude-sonnet", name: "Sonnet", efforts: [] }],
  checkedAt: "2026-11-29T00:00:00.000Z",
});

const claude = decodeSnapshot({
  id: "claude-work",
  kind: "claude",
  name: "Claude (work)",
  enabled: true,
  status: "ready",
  binaryPath: "claude",
  launchArgs: "",
  models: [
    { slug: "claude-opus", name: "Opus", efforts: ["high"] },
    { slug: "claude-sonnet-4-5", name: "Sonnet 4.5", isDefault: true, efforts: ["medium"] },
  ],
  checkedAt: "2026-11-29T00:00:00.000Z",
});

const disabled = decodeSnapshot({
  id: "codex",
  kind: "codex",
  name: "Codex",
  enabled: false,
  status: "disabled",
  binaryPath: "codex",
  launchArgs: "",
  models: [],
  checkedAt: "2026-11-29T00:00:00.000Z",
});

const snaps = [opencode, claude, disabled];

describe("buildCapabilitiesProviders", () => {
  it("caps large model lists and flags truncation", () => {
    const [oc, cl] = buildCapabilitiesProviders(snaps, {});
    expect(oc?.models).toHaveLength(DEFAULT_MODEL_CAP);
    expect(oc?.modelCount).toBe(41);
    expect(oc?.modelsTruncated).toBe(true);
    expect(cl?.models).toHaveLength(2);
    expect(cl && "modelCount" in cl).toBe(false);
    expect(cl && "modelsTruncated" in cl).toBe(false);
  });

  it("marks only ready providers as delegatable", () => {
    const unauthenticated = decodeSnapshot({
      id: "copilot",
      kind: "acp-registry",
      name: "Copilot",
      enabled: true,
      status: "unauthenticated",
      binaryPath: "copilot",
      launchArgs: "",
      models: [],
      checkedAt: "2026-11-29T00:00:00.000Z",
    });
    expect(
      buildCapabilitiesProviders([claude, unauthenticated], { includeUnavailable: true }).map(
        (p) => p.delegatable,
      ),
    ).toEqual([true, false]);
  });

  it("lists only providers that can take work unless unavailable ones are asked for", () => {
    const signedOut = decodeSnapshot({ ...opencode, id: "copilot", status: "unauthenticated" });
    const both = [claude, signedOut, disabled];
    expect(buildCapabilitiesProviders(both, {}).map((p) => String(p.id))).toEqual(["claude-work"]);
    expect(listHiddenProviders(both, {})).toEqual([
      { id: signedOut.id, status: "unauthenticated" },
    ]);
    expect(listHiddenProviders(both, { includeUnavailable: true })).toEqual([]);
    expect(buildCapabilitiesProviders(both, { providerId: "copilot" })).toHaveLength(1);
  });

  it("shows only the default model of a provider that cannot take work", () => {
    const signedOut = decodeSnapshot({ ...opencode, status: "unauthenticated" });
    const [view] = buildCapabilitiesProviders([signedOut], { includeUnavailable: true });
    expect(view?.models.map((m) => m.slug)).toEqual(["oc-30"]);
    expect(view?.modelCount).toBe(41);
    expect(view?.modelsTruncated).toBe(true);
  });

  it("omits disabled providers", () => {
    expect(buildCapabilitiesProviders(snaps, {}).map((p) => String(p.id))).toEqual([
      "opencode",
      "claude-work",
    ]);
  });

  it("keeps the default model first", () => {
    const [oc, cl] = buildCapabilitiesProviders(snaps, {});
    expect(oc?.models[0]?.slug).toBe("oc-30");
    expect(oc?.models[1]?.slug).toBe("oc-0");
    expect(oc?.models[0]?.isDefault).toBe(true);
    expect(oc?.models.slice(1).some((m) => "isDefault" in m)).toBe(false);
    expect(cl?.models.map((m) => m.slug)).toEqual(["claude-sonnet-4-5", "claude-opus"]);
  });

  it("flags only the effective defaultModel and sorts it first", () => {
    const codex = decodeSnapshot({
      id: "codex",
      kind: "codex",
      name: "Codex",
      enabled: true,
      status: "ready",
      binaryPath: "codex",
      launchArgs: "",
      defaultModel: "b",
      models: [
        { slug: "a", name: "A", isDefault: true, efforts: [] },
        { slug: "b", name: "B", efforts: [] },
      ],
      checkedAt: "2026-11-29T00:00:00.000Z",
    });
    const [cx] = buildCapabilitiesProviders([codex], {});
    expect(cx?.models.map((m) => m.slug)).toEqual(["b", "a"]);
    expect(cx?.models[0]?.isDefault).toBe(true);
    expect(cx?.models[1] && "isDefault" in cx.models[1]).toBe(false);
  });

  it("keeps catalog isDefault flags when defaultModel matches no model", () => {
    const oc = decodeSnapshot({
      id: "opencode",
      kind: "opencode",
      name: "OpenCode",
      enabled: true,
      status: "ready",
      binaryPath: "opencode",
      launchArgs: "",
      defaultModel: "default",
      models: [
        { slug: "a", name: "A", efforts: [] },
        { slug: "b", name: "B", isDefault: true, efforts: [] },
      ],
      checkedAt: "2026-11-29T00:00:00.000Z",
    });
    const [view] = buildCapabilitiesProviders([oc], {});
    expect(String(view?.defaultModel)).toBe("b");
    expect(view?.models).toEqual([
      { slug: "b", name: "B", isDefault: true, efforts: [] },
      { slug: "a", name: "A", efforts: [] },
    ]);
  });

  it("strips host-local launch fields and credentials", () => {
    for (const p of buildCapabilitiesProviders(snaps, {})) {
      expect("binaryPath" in p).toBe(false);
      expect("resolvedPath" in p).toBe(false);
      expect("launchArgs" in p).toBe(false);
      expect("env" in p).toBe(false);
      expect("homePath" in p).toBe(false);
      expect("shadowHomePath" in p).toBe(false);
      expect(p.checkedAt).toBe("2026-11-29T00:00:00.000Z");
    }
  });

  it("filters by providerId and returns every model", () => {
    const result = buildCapabilitiesProviders(snaps, { providerId: "opencode" });
    expect(result).toHaveLength(1);
    expect(result[0]?.models).toHaveLength(41);
    expect(result[0]?.models[0]?.slug).toBe("oc-30");
    expect(result[0]?.modelsTruncated).toBeUndefined();
  });

  it("throws for an unknown or disabled providerId, listing enabled IDs", () => {
    expect(() => buildCapabilitiesProviders(snaps, { providerId: "opencod" })).toThrow(
      "Unknown or disabled providerId 'opencod'. Enabled providers: opencode, claude-work.",
    );
    expect(() => buildCapabilitiesProviders(snaps, { providerId: "codex" })).toThrow(
      "Unknown or disabled providerId 'codex'. Enabled providers: opencode, claude-work.",
    );
  });

  it("returns an empty list when modelQuery matches nothing", () => {
    expect(buildCapabilitiesProviders(snaps, { modelQuery: "no-such-model" })).toEqual([]);
  });

  it("matches modelQuery case-insensitively on slug or name", () => {
    const result = buildCapabilitiesProviders(snaps, { modelQuery: "SONNET" });
    expect(result.map((p) => [String(p.id), p.models.map((m) => m.slug)])).toEqual([
      ["opencode", ["anthropic/claude-sonnet"]],
      ["claude-work", ["claude-sonnet-4-5"]],
    ]);
    const byName = buildCapabilitiesProviders(snaps, { modelQuery: "oc model 1" });
    expect(byName[0]?.models).toHaveLength(11);
    expect(byName[0]?.modelsTruncated).toBeUndefined();
  });

  it("returns all modelQuery matches beyond the cap with default first", () => {
    const [oc] = buildCapabilitiesProviders(snaps, { modelQuery: "oc-" });
    expect(oc?.models).toHaveLength(40);
    expect(oc?.models[0]?.slug).toBe("oc-30");
  });

  it("combines providerId and modelQuery", () => {
    const result = buildCapabilitiesProviders(snaps, {
      providerId: "claude-work",
      modelQuery: "opus",
    });
    expect(result.map((p) => p.models.map((m) => m.slug))).toEqual([["claude-opus"]]);
  });

  it("treats a blank modelQuery as absent", () => {
    const [oc] = buildCapabilitiesProviders(snaps, { modelQuery: "  " });
    expect(oc?.modelsTruncated).toBe(true);
  });
});

describe("Antigravity in capabilities", () => {
  const antigravity = decodeSnapshot({
    id: "antigravity-api",
    kind: "antigravity",
    name: "Antigravity API",
    enabled: true,
    status: "ready",
    authMethod: "gemini-api-key",
    binaryPath: "agy",
    launchArgs: "",
    models: models("gemini", 3),
    checkedAt: "2026-11-29T00:00:00.000Z",
  });
  const acpWrapped = decodeSnapshot({
    ...antigravity,
    id: "acp-agy",
    kind: "acp-registry",
    binaryPath: "/opt/bin/agy",
  });
  const all = [claude, antigravity, acpWrapped];

  for (const caller of ["claude", "codex", undefined] as const) {
    it(`hides ready Antigravity providers from a caller on ${caller ?? "an unknown provider"}`, () => {
      expect(buildCapabilitiesProviders(all, {}, caller).map((p) => String(p.id))).toEqual([
        "claude-work",
      ]);
      const hidden = listHiddenProviders(all, {}, caller);
      expect(hidden.map((p) => String(p.id))).toEqual(["antigravity-api", "acp-agy"]);
      for (const p of hidden) expect(p.delegationBlockedReason).toContain("Terms of Service");
    });

    it(`explains the block to ${caller ?? "an unknown provider"} when the provider is asked for`, () => {
      for (const args of [{ includeUnavailable: true }, { providerId: "antigravity-api" }]) {
        const view = buildCapabilitiesProviders(all, args, caller).find(
          (p) => p.id === antigravity.id,
        );
        expect(view?.delegatable).toBe(false);
        expect(view?.delegationBlockedReason).toContain("Antigravity Terms of Service");
      }
    });
  }

  it("keeps Antigravity delegatable for an Antigravity caller", () => {
    const views = buildCapabilitiesProviders(all, {}, "antigravity");
    expect(views.map((p) => p.delegatable)).toEqual([true, true, true]);
    for (const view of views) expect(view.delegationBlockedReason).toBeUndefined();
    expect(listHiddenProviders(all, {}, "antigravity")).toEqual([]);
  });
});
