import type { PreviewHistoryAction } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import type { CdpClient } from "./cdpClient.ts";

const NavigateResult = Schema.Struct({ errorText: Schema.optionalKey(Schema.String) });
const NavigationHistory = Schema.Struct({
  currentIndex: Schema.Number,
  entries: Schema.Array(Schema.Struct({ id: Schema.Number })),
});
const EvalResult = Schema.Struct({
  result: Schema.Struct({ value: Schema.optionalKey(Schema.Unknown) }),
});

type SettleMode = "load" | "history";

const isDocumentComplete = async (cdp: CdpClient): Promise<boolean> => {
  const response = await cdp.send("Runtime.evaluate", {
    expression: "document.readyState",
    returnByValue: true,
  });
  return Schema.decodeUnknownSync(EvalResult)(response).result.value === "complete";
};

// A history step can land on a fresh document (load fires), a same-document entry
// (only navigatedWithinDocument fires), or a back/forward cache restore (only frameNavigated fires).
const settleAfter = async (
  cdp: CdpClient,
  mode: SettleMode,
  trigger: () => Promise<void>,
  timeoutMs: number,
): Promise<void> => {
  const offs: Array<() => void> = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const settled = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, timeoutMs);
    offs.push(cdp.on("Page.loadEventFired", () => resolve()));
    if (mode === "load") return;

    offs.push(
      cdp.on("Page.frameNavigated", (params) => {
        if (params.type === "BackForwardCacheRestore") resolve();
      }),
      cdp.on("Page.navigatedWithinDocument", () => {
        isDocumentComplete(cdp).then(
          (complete) => complete && resolve(),
          () => undefined,
        );
      }),
    );
  });

  try {
    await trigger();
    await settled;
  } finally {
    clearTimeout(timer);
    for (const off of offs) off();
  }
};

export const navigateAndSettle = (cdp: CdpClient, url: string, timeoutMs: number) =>
  settleAfter(
    cdp,
    "load",
    async () => {
      const result = Schema.decodeUnknownSync(NavigateResult)(
        await cdp.send("Page.navigate", { url }),
      );
      if (result.errorText !== undefined && result.errorText.length > 0) {
        throw new Error(
          `Could not load ${url}: ${result.errorText}. Check that the server is running and the URL is reachable.`,
        );
      }
    },
    timeoutMs,
  );

export const traverseHistory = async (
  cdp: CdpClient,
  action: PreviewHistoryAction,
  timeoutMs: number,
): Promise<boolean> => {
  if (action === "reload") {
    await settleAfter(cdp, "load", async () => void (await cdp.send("Page.reload")), timeoutMs);
    return true;
  }

  const history = Schema.decodeUnknownSync(NavigationHistory)(
    await cdp.send("Page.getNavigationHistory"),
  );
  const entry = history.entries[history.currentIndex + (action === "back" ? -1 : 1)];
  if (entry === undefined) return false;

  await settleAfter(
    cdp,
    "history",
    async () => void (await cdp.send("Page.navigateToHistoryEntry", { entryId: entry.id })),
    timeoutMs,
  );
  return true;
};
