import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import {
  type AnswerSecretRequestInput,
  type SecretRequest,
  SecretRequestId,
  VaultSecretId,
  type SavedSecretSummary,
} from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import { act, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import { getPlatformApi } from "../../../src/lib/platformEvents.ts";

type ClientModule = typeof import("react-dom/client");
type CardModule = typeof import("../../../src/components/thread/SecretRequestCard.tsx");

const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/button", import.meta.dir),
);

const SECRET = "ghp_never_in_the_dom_123";

let isoLayoutEffect: Record<string, unknown>;
let client: ClientModule;
let cardModule: CardModule;
let root: Root | null = null;
let restoreList: (() => void) | undefined;

beforeAll(async () => {
  isoLayoutEffect = { ...(await import(ISO_LAYOUT_EFFECT)) };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  cardModule = await import("../../../src/components/thread/SecretRequestCard.tsx");
});

afterEach(async () => {
  restoreList?.();
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  await mock.module(ISO_LAYOUT_EFFECT, () => isoLayoutEffect);
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const request: SecretRequest = {
  id: SecretRequestId.make("req-1"),
  threadId: ThreadId.make("thread-1"),
  label: "GitHub token",
  reason: "Configure the GitHub MCP server.",
  url: "https://github.com/settings/tokens",
  delivery: "secretRef",
  status: "pending",
  createdAt: "2026-12-07T00:00:00.000Z",
  expiresAt: "2026-12-07T00:10:00.000Z",
};

test("returning after leaving chat fetches requests that arrived while unsubscribed", async () => {
  const api = await getPlatformApi();
  const list = spyOn(api, "listSecretRequests")
    .mockResolvedValueOnce([])
    .mockResolvedValue([request]);
  const container = document.createElement("div");
  root = client.createRoot(container);

  function Requests() {
    const { requests } = cardModule.useSecretRequests(request.threadId);
    return <span>{requests.length}</span>;
  }

  try {
    await act(async () => root?.render(<Requests />));
    expect(container.textContent).toBe("0");
    await act(async () => root?.render(null));
    await act(async () => root?.render(<Requests />));
    expect(container.textContent).toBe("1");
  } finally {
    list.mockRestore();
  }
});

const mount = async (onAnswer?: () => Promise<void>, entries: SavedSecretSummary[] = []) => {
  const list = spyOn(await getPlatformApi(), "listSavedSecrets").mockResolvedValue(entries);
  restoreList = () => list.mockRestore();
  const answers: Array<AnswerSecretRequestInput> = [];
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () =>
    root?.render(
      <cardModule.SecretRequestCard
        request={{ ...request, suggestedKey: "GH_TOKEN" }}
        onAnswer={async (_request, input) => {
          answers.push(input);
          await onAnswer?.();
        }}
      />,
    ),
  );
  const input = container.querySelector("input")!;
  const button = (label: string) =>
    [...container.querySelectorAll("button")].find((b) => b.textContent === label)!;

  const type = async (text: string) => {
    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setValue.call(input, text);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const press = async (key: string) =>
    act(async () => {
      container
        .querySelector("input")!
        .dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    });

  return { answers, container, input, button, type, press };
};

describe("SecretRequestCard", () => {
  test("masks the input and keeps the value out of the DOM markup", async () => {
    const card = await mount();
    expect(card.input.type).toBe("password");
    expect(card.input.autocomplete).toBe("off");
    expect(card.container.textContent).toContain("GitHub token");
    expect(card.container.querySelector("a")?.getAttribute("rel")).toBe("noopener noreferrer");

    await card.type(SECRET);
    expect(card.container.innerHTML).not.toContain(SECRET);
    expect(card.button("Send securely").disabled).toBe(false);
  });

  test("sends the secret on click and clears the field", async () => {
    const card = await mount();
    expect(card.button("Send securely").disabled).toBe(true);
    await card.type(SECRET);
    await act(async () => card.button("Send securely").click());

    expect(card.answers).toEqual([{ type: "secret", secret: SECRET }]);
    expect(card.input.value).toBe("");
  });

  test("Enter submits, Escape declines, and Decline declines", async () => {
    const card = await mount();
    await card.press("Enter");
    expect(card.answers).toEqual([]);

    await card.type(SECRET);
    await card.press("Enter");
    await card.press("Escape");
    await act(async () => card.button("Decline").click());

    expect(card.answers).toEqual([
      { type: "secret", secret: SECRET },
      { type: "decline" },
      { type: "decline" },
    ]);
  });

  test("saves only on opt-in with the suggested name and clears the input immediately", async () => {
    const card = await mount();
    await card.type(SECRET);
    await act(async () =>
      card.container.querySelector<HTMLInputElement>("input[type=checkbox]")!.click(),
    );
    expect(
      card.container.querySelector<HTMLInputElement>('[aria-label="Secret name"]')?.value,
    ).toBe("GH_TOKEN");
    await act(async () => {
      card.button("Send securely").click();
      expect(card.input.value).toBe("");
    });
    expect(card.answers).toEqual([
      { type: "secret", secret: SECRET, saveToVault: { name: "GH_TOKEN", label: request.label } },
    ]);
  });

  test("offers matching entries first and submits only the chosen ID", async () => {
    const item = {
      id: VaultSecretId.make(crypto.randomUUID()),
      name: "GH_TOKEN",
      label: "GitHub",
      masked: "••••1234",
      createdAt: request.createdAt,
      updatedAt: request.createdAt,
      lastUsedAt: null,
    };
    const card = await mount(undefined, [
      { ...item, id: VaultSecretId.make(crypto.randomUUID()), name: "OTHER" },
      item,
    ]);
    const select = card.container.querySelector("select")!;
    expect(select.options[1]?.value).toBe(item.id);
    expect(card.button("Send securely").disabled).toBe(true);
    await act(async () => {
      select.value = item.id;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(card.container.querySelector("input")).toBeNull();
    await act(async () => card.button("Send securely").click());
    expect(card.answers).toEqual([{ type: "vault", vaultSecretId: item.id }]);
  });

  test("shows the error and clears the value when sending fails", async () => {
    const card = await mount(() =>
      Promise.reject(new Error("This secret request is no longer open.")),
    );
    await card.type(SECRET);
    await act(async () => card.button("Send securely").click());

    expect(card.container.querySelector("[role=alert]")?.textContent).toBe(
      "This secret request is no longer open.",
    );
    expect(card.input.value).toBe("");
  });
});
