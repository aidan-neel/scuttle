import { describe, expect, test } from "bun:test";
import type { ProviderAuthInfo, ProviderLoginState } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import {
  authBadge,
  authPanel,
  canSignInFromRow,
  formatSavedAt,
  isLoginCancellable,
  isLoginSettled,
  loginFailureCopy,
  urlHost,
} from "../../../src/components/settings/providerAuthModel.ts";

const KEY_SPEC = {
  label: "OpenAI API key",
  placeholder: "sk-…",
  docsUrl: "https://platform.openai.com/api-keys",
};

const info = (patch: Partial<ProviderAuthInfo> = {}): ProviderAuthInfo => ({
  providerId: ProviderId.make("codex"),
  capabilities: {
    login: { kind: "cli", command: "codex login" },
    apiKey: null,
    signOut: true,
    installCommand: "npm install -g @openai/codex",
  },
  status: { kind: "signed_out" },
  apiKey: null,
  login: null,
  ...patch,
});

describe("authBadge", () => {
  test("a signed-out provider reads as a warning without detail", () => {
    expect(authBadge(info())).toEqual({ tone: "warning", label: "Not signed in", detail: null });
  });

  test("an account connection shows the account as its detail", () => {
    const badge = authBadge(
      info({ status: { kind: "connected", method: "account", account: "ChatGPT" } }),
    );
    expect(badge).toEqual({ tone: "success", label: "Connected", detail: "ChatGPT" });
  });

  test("an API key connection shows the masked key", () => {
    const badge = authBadge(
      info({
        status: { kind: "connected", method: "api_key", account: null },
        apiKey: { masked: "••••1234", savedAt: "2026-12-01T10:00:00.000Z" },
      }),
    );
    expect(badge.detail).toBe("API key ••••1234");
  });

  test("an error stays a short label and never repeats the server message", () => {
    const badge = authBadge(info({ status: { kind: "error", message: "probe crashed" } }));
    expect(badge).toEqual({ tone: "danger", label: "Needs attention", detail: null });
  });

  test("checking, disabled and not installed stay quiet", () => {
    expect(authBadge(info({ status: { kind: "checking" } })).tone).toBe("pending");
    expect(authBadge(info({ status: { kind: "disabled" } })).label).toBe("Disabled");
    expect(authBadge(info({ status: { kind: "not_installed" } })).label).toBe("Not installed");
  });
});

describe("canSignInFromRow", () => {
  test("offers the one-click sign-in only for a signed-out CLI login", () => {
    expect(canSignInFromRow(info())).toBe(true);
    const terminal = info({
      capabilities: { ...info().capabilities, login: { kind: "terminal", command: "agy" } },
    });
    expect(canSignInFromRow(terminal)).toBe(false);
    const connected = info({ status: { kind: "connected", method: "account", account: null } });
    expect(canSignInFromRow(connected)).toBe(false);
  });
});

describe("authPanel", () => {
  test("not installed prefers the install command over the setup hint", () => {
    const panel = authPanel(info({ status: { kind: "not_installed" } }), "brew install codex");
    expect(panel).toEqual({ kind: "not_installed", command: "npm install -g @openai/codex" });
  });

  test("not installed falls back to the setup hint when there is no install command", () => {
    const bare = info({
      status: { kind: "not_installed" },
      capabilities: { ...info().capabilities, installCommand: null },
    });
    expect(authPanel(bare, "brew install codex")).toEqual({
      kind: "not_installed",
      command: "brew install codex",
    });
  });

  test("an error keeps the full message and the API key option", () => {
    const panel = authPanel(
      info({
        status: { kind: "error", message: "probe crashed" },
        capabilities: { ...info().capabilities, apiKey: KEY_SPEC },
      }),
      null,
    );
    expect(panel).toEqual({ kind: "error", message: "probe crashed", apiKey: KEY_SPEC });
  });

  test("a terminal login exposes its command and the API key option", () => {
    const panel = authPanel(
      info({
        capabilities: {
          ...info().capabilities,
          login: { kind: "terminal", command: "agy auth login" },
          apiKey: KEY_SPEC,
        },
      }),
      null,
    );
    expect(panel).toEqual({
      kind: "signed_out",
      login: "terminal",
      command: "agy auth login",
      apiKey: KEY_SPEC,
    });
  });

  test("an account connection with a CLI login can re-authenticate and sign out", () => {
    const panel = authPanel(
      info({ status: { kind: "connected", method: "account", account: "me@example.com" } }),
      null,
    );
    expect(panel).toMatchObject({
      kind: "connected_account",
      account: "me@example.com",
      reauthenticate: true,
      signOut: true,
    });
  });

  test("a stored key allows removal even when the provider has no sign-out", () => {
    const panel = authPanel(
      info({
        capabilities: { ...info().capabilities, signOut: false, apiKey: KEY_SPEC },
        status: { kind: "connected", method: "api_key", account: null },
        apiKey: { masked: "••••1234", savedAt: "2026-12-01T10:00:00.000Z" },
      }),
      null,
    );
    expect(panel).toMatchObject({ kind: "connected_api_key", signOut: true, spec: KEY_SPEC });
  });
});

describe("login states", () => {
  test("connected, failed and cancelled settle the flow; the rest keep polling", () => {
    const states: ReadonlyArray<[ProviderLoginState, boolean]> = [
      [{ kind: "starting" }, false],
      [{ kind: "awaiting_user", url: null, code: null, acceptsCode: false, message: "" }, false],
      [{ kind: "verifying" }, false],
      [{ kind: "connected" }, true],
      [{ kind: "failed", reason: "timeout", message: "" }, true],
      [{ kind: "cancelled" }, true],
    ];
    for (const [state, settled] of states) expect(isLoginSettled(state)).toBe(settled);
  });

  test("only starting and awaiting logins can be cancelled; verifying already wrote credentials", () => {
    const states: ReadonlyArray<[ProviderLoginState, boolean]> = [
      [{ kind: "starting" }, true],
      [{ kind: "awaiting_user", url: null, code: null, acceptsCode: true, message: "" }, true],
      [{ kind: "verifying" }, false],
      [{ kind: "connected" }, false],
      [{ kind: "cancelled" }, false],
    ];
    for (const [state, cancellable] of states) expect(isLoginCancellable(state)).toBe(cancellable);
  });

  test("failure copy names the provider and keeps a distinct server message as detail", () => {
    const copy = loginFailureCopy(
      { kind: "failed", reason: "spawn", message: "ENOENT: codex" },
      "Codex",
    );
    expect(copy.title).toContain("Codex CLI");
    expect(copy.detail).toBe("ENOENT: codex");
  });

  test("failure copy drops an empty server message", () => {
    const copy = loginFailureCopy({ kind: "failed", reason: "timeout", message: "  " }, "Codex");
    expect(copy.detail).toBeNull();
  });
});

describe("formatting", () => {
  test("urlHost strips www and rejects junk", () => {
    expect(urlHost("https://www.claude.ai/oauth/authorize?x=1")).toBe("claude.ai");
    expect(urlHost("not a url")).toBeNull();
    expect(urlHost(null)).toBeNull();
  });

  test("formatSavedAt adds the year only for another year", () => {
    const now = new Date("2026-12-07T12:00:00.000Z");
    expect(formatSavedAt("2026-12-01T12:00:00.000Z", now)).toBe("Dec 1");
    expect(formatSavedAt("2025-03-04T12:00:00.000Z", now)).toBe("Mar 4, 2025");
    expect(formatSavedAt("garbage", now)).toBe("");
  });
});
