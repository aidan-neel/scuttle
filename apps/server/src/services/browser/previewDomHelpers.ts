import {
  PREVIEW_PRESET_DIMENSIONS,
  type PreviewActionInput,
  type PreviewConsoleEntry,
  type PreviewNavigateInput,
  type PreviewNetworkError,
  type PreviewOpenInput,
  type PreviewResizeInput,
  type PreviewViewportPreset,
} from "@scuttle/contracts";
import type { CdpPageHandle } from "./CdpBrowserEngine.ts";
import type { CdpClient } from "./cdpClient.ts";

export interface DomTargetSpec {
  readonly locator?: string | undefined;
  readonly selector?: string | undefined;
}
export interface SnapshotElementPayload {
  readonly ref: string;
  readonly role: string;
  readonly name: string;
  readonly value?: string;
  readonly tag?: string;
  readonly disabled?: boolean;
}
export interface SnapshotEvalPayload {
  readonly url: string;
  readonly title: string;
  readonly text: string;
  readonly elements: ReadonlyArray<SnapshotElementPayload>;
}
export interface WaitCheckPayload {
  readonly matched: boolean;
  readonly url: string;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const pushBounded = <T>(buf: Array<T>, item: T, limit: number): void => {
  buf.push(item);
  if (buf.length > limit) buf.splice(0, buf.length - limit);
};

const normalizePath = (p?: string): string => {
  const t = p?.trim() ?? "";
  if (!t) return "";
  return t.startsWith("/") || t.startsWith("?") || t.startsWith("#") ? t : `/${t}`;
};

export const normalizePreviewUrlResult = (
  input: PreviewOpenInput | PreviewNavigateInput,
  requireTarget: boolean,
):
  | { readonly ok: true; readonly url: string }
  | { readonly ok: false; readonly detail: string } => {
  if (input.port !== undefined) {
    if (!Number.isInteger(input.port) || input.port < 1 || input.port > 65535) {
      return { ok: false, detail: `Invalid preview port: ${String(input.port)}.` };
    }
    return { ok: true, url: `http://127.0.0.1:${input.port}${normalizePath(input.path)}` };
  }
  const rawUrl = input.url?.trim();
  if (!rawUrl) {
    return requireTarget
      ? { ok: false, detail: "Preview navigation requires either 'url' or 'port'." }
      : { ok: true, url: "about:blank" };
  }
  if (rawUrl === "about:blank") return { ok: true, url: rawUrl };
  const isLoopback = /^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)(:|\/|$)/i.test(rawUrl);
  const withScheme = /^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(rawUrl)
    ? rawUrl
    : `${isLoopback ? "http" : "https"}://${rawUrl}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return { ok: false, detail: `Invalid preview URL: ${rawUrl}` };
  }
  if (!["http:", "https:", "data:", "file:", "about:"].includes(parsed.protocol)) {
    return { ok: false, detail: `Unsupported preview URL protocol: ${parsed.protocol}` };
  }
  if (input.path && parsed.pathname === "/" && !rawUrl.endsWith("/")) {
    return { ok: true, url: new URL(normalizePath(input.path), parsed).toString() };
  }
  return { ok: true, url: parsed.toString() };
};

export const resolvePreviewDimensions = (
  input: PreviewResizeInput,
  fallback: {
    readonly width: number;
    readonly height: number;
    readonly mobile: boolean;
    readonly preset?: PreviewViewportPreset;
  },
) => {
  const spec = input.preset ? PREVIEW_PRESET_DIMENSIONS[input.preset] : undefined;
  let width = Math.max(100, Math.round(input.width ?? spec?.width ?? fallback.width));
  let height = Math.max(100, Math.round(input.height ?? spec?.height ?? fallback.height));
  const mobile = input.mobile ?? spec?.mobile ?? fallback.mobile;
  const preset =
    input.preset ??
    (input.width === undefined && input.height === undefined ? fallback.preset : undefined);
  if (input.orientation === "landscape" && width < height) [width, height] = [height, width];
  else if (input.orientation === "portrait" && width > height) [width, height] = [height, width];
  return { width, height, mobile, preset };
};

export const formatCdpConsoleArgs = (args: unknown): string => {
  if (!Array.isArray(args)) return "";
  return args
    .map((arg) => {
      if (!isRecord(arg)) return String(arg);
      if (["string", "number", "boolean"].includes(typeof arg.value)) return String(arg.value);
      if (typeof arg.description === "string") return arg.description;
      return typeof arg.type === "string" ? `[${arg.type}]` : "";
    })
    .filter(Boolean)
    .join(" ");
};

export const parseAriaRef = (locator: string): string | null => {
  const t = locator.trim();
  if (t.startsWith("aria-ref=")) return t.slice(9).trim() || null;
  return /^e\d+$/.test(t) ? t : null;
};

export const resolveCssSelector = (target: DomTargetSpec): string | null => {
  if (target.locator?.trim()) {
    const ref = parseAriaRef(target.locator);
    if (ref !== null) return `[data-scuttle-preview-ref=${JSON.stringify(ref)}]`;
    const t = target.locator.trim();
    return t.startsWith("css=") ? t.slice(4).trim() : t;
  }
  return target.selector?.trim() || null;
};

const NAV_KEYS = [
  "PageUp",
  "PageDown",
  "End",
  "Home",
  "ArrowLeft",
  "ArrowUp",
  "ArrowRight",
  "ArrowDown",
];
const EXTRA_VK: Record<string, number> = {
  Enter: 13,
  Tab: 9,
  Escape: 27,
  Backspace: 8,
  Delete: 46,
  " ": 32,
  Space: 32,
};

export const buildDomActionKeySpec = (rawKey: string) => {
  const navIdx = NAV_KEYS.indexOf(rawKey);
  const vk = navIdx >= 0 ? 33 + navIdx : EXTRA_VK[rawKey];
  if (vk !== undefined) {
    const key = rawKey === "Space" ? " " : rawKey;
    const text = rawKey === "Enter" ? "\r" : key === " " ? " " : undefined;
    return {
      key,
      code: key === " " ? "Space" : key,
      windowsVirtualKeyCode: vk,
      ...(text ? { text } : {}),
    };
  }
  const u = rawKey.toUpperCase();
  const c = u.charCodeAt(0);
  const single = rawKey.length === 1;
  const code = single
    ? c >= 65 && c <= 90
      ? `Key${u}`
      : c >= 48 && c <= 57
        ? `Digit${u}`
        : rawKey
    : rawKey;
  return {
    key: rawKey,
    code,
    windowsVirtualKeyCode: single ? c : 0,
    ...(single ? { text: rawKey } : {}),
  };
};

export const buildSnapshotScript = (maxTextBytes = 20_480): string => `(() => {
  const SEL = 'a[href],button,input,select,textarea,summary,[role],[tabindex]:not([tabindex="-1"]),[contenteditable="true"],[contenteditable=""]';
  for (const prev of document.querySelectorAll("[data-scuttle-preview-ref]")) prev.removeAttribute("data-scuttle-preview-ref");
  const clean = (s) => (s || "").replace(/\\s+/g, " ").trim();
  const isVisible = (el) => {
    if ((el.tagName === "INPUT" && el.type === "hidden") || el.hidden || el.closest('[hidden],[aria-hidden="true"]')) return false;
    const cs = getComputedStyle(el), r = el.getBoundingClientRect();
    return cs.display !== "none" && cs.visibility !== "hidden" && (r.width > 0 || r.height > 0);
  };
  const ROLES = { a: "link", button: "button", summary: "button", select: "combobox", textarea: "textbox" };
  const INPUT_ROLES = { checkbox: "checkbox", radio: "radio", submit: "button", button: "button", reset: "button", range: "slider", search: "searchbox", number: "spinbutton" };
  const inferRole = (el) => clean(el.getAttribute("role")) || ROLES[el.tagName.toLowerCase()] || (el.tagName === "INPUT" ? INPUT_ROLES[(el.type || "text").toLowerCase()] || "textbox" : el.isContentEditable ? "textbox" : "generic");
  const inferName = (el) => {
    const aria = clean(el.getAttribute("aria-label"));
    if (aria) return aria.slice(0, 200);
    const labelledBy = clean(el.getAttribute("aria-labelledby"));
    const byIds = labelledBy ? labelledBy.split(/\\s+/).map((id) => clean(document.getElementById(id)?.textContent)).filter(Boolean).join(" ") : "";
    const forLbl = el.id ? clean(document.querySelector('label[for="' + CSS.escape(el.id) + '"]')?.textContent) : "";
    const lbl = byIds || forLbl || clean(el.closest("label")?.textContent) || clean(el.getAttribute("alt") || el.getAttribute("title") || el.getAttribute("placeholder"));
    if (lbl) return lbl.slice(0, 200);
    const tag = el.tagName.toLowerCase();
    if (tag === "input" && ["submit", "button", "reset"].includes((el.type || "").toLowerCase())) return clean(el.value).slice(0, 200);
    return tag !== "input" && tag !== "select" && tag !== "textarea" ? clean(el.innerText || el.textContent).slice(0, 200) : "";
  };
  const inferValue = (el) => {
    const tag = el.tagName.toLowerCase(), t = (el.type || "text").toLowerCase();
    if (tag === "input" && (t === "checkbox" || t === "radio")) return el.checked ? "checked" : "unchecked";
    if (tag === "input" || tag === "textarea" || tag === "select") return el.value ? String(el.value) : undefined;
    return el.isContentEditable ? clean(el.textContent) || undefined : undefined;
  };
  const elements = [];
  for (const el of document.querySelectorAll(SEL)) {
    if (!isVisible(el)) continue;
    const ref = "e" + (elements.length + 1);
    el.setAttribute("data-scuttle-preview-ref", ref);
    const node = { ref, role: inferRole(el), name: inferName(el), tag: el.tagName.toLowerCase() };
    const val = inferValue(el);
    if (val !== undefined) node.value = val;
    if (el.disabled === true || el.getAttribute("aria-disabled") === "true") node.disabled = true;
    elements.push(node);
    if (elements.length >= 300) break;
  }
  const rawText = (document.body?.innerText || document.documentElement?.innerText || "").trim();
  const encoder = new TextEncoder();
  let text = rawText;
  if (encoder.encode(text).length > ${maxTextBytes}) {
    let lo = 0, hi = text.length;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (encoder.encode(text.slice(0, mid)).length <= ${maxTextBytes}) lo = mid; else hi = mid - 1;
    }
    text = text.slice(0, lo);
  }
  return { url: location.href, title: document.title || "", text, elements };
})()`;

const queryElCode = (selJson: string, notFoundErr: string) =>
  `let el = null; try { el = document.querySelector(${selJson}); } catch (err) { return { ok: false, found: false, error: err instanceof Error ? err.message : String(err) }; } if (!el) return { ok: false, found: false, error: ${notFoundErr} };`;

export const buildTargetResolveScript = (target: DomTargetSpec): string => {
  const sel = resolveCssSelector(target);
  if (!sel) return `(() => ({ found: false, error: "No locator or selector provided." }))()`;
  return `(() => {
    ${queryElCode(JSON.stringify(sel), JSON.stringify(`Target element not found: ${sel}`))}
    el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    const r = el.getBoundingClientRect();
    return { found: true, x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`;
};

export const buildFillScript = (target: DomTargetSpec, value: string): string => {
  const sel = resolveCssSelector(target);
  const findCode = sel
    ? queryElCode(JSON.stringify(sel), '"Target element not found for fill."')
    : 'const el = document.activeElement; if (!el) return { ok: false, error: "Target element not found for fill." };';
  return `(() => {
    ${findCode}
    el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    if (typeof el.focus === "function") el.focus();
    const val = ${JSON.stringify(value)}, tag = el.tagName.toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select") {
      const proto = tag === "input" ? HTMLInputElement.prototype : tag === "textarea" ? HTMLTextAreaElement.prototype : null;
      const setter = proto ? Object.getOwnPropertyDescriptor(proto, "value")?.set : null;
      if (setter) setter.call(el, val); else el.value = val;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return { ok: true };
    }
    if (el.isContentEditable) {
      el.textContent = val;
      el.dispatchEvent(new InputEvent("input", { bubbles: true, data: val }));
      return { ok: true };
    }
    return { ok: false, error: "Element <" + tag + "> is not fillable." };
  })()`;
};

export const buildScrollScript = (target: DomTargetSpec, deltaY: number): string => {
  const sel = resolveCssSelector(target);
  if (!sel)
    return `(() => { window.scrollBy({ top: ${JSON.stringify(deltaY)}, behavior: "instant" }); return { ok: true }; })()`;
  return `(() => {
    ${queryElCode(JSON.stringify(sel), '"Target element not found for scroll."')}
    el.scrollBy({ top: ${JSON.stringify(deltaY)}, behavior: "instant" });
    return { ok: true };
  })()`;
};

export const buildWaitCheckScript = (criteria: {
  readonly selector?: string | undefined;
  readonly text?: string | undefined;
  readonly urlIncludes?: string | undefined;
}): string => `(() => {
  const sel = ${JSON.stringify(criteria.selector ?? null)}, text = ${JSON.stringify(criteria.text ?? null)}, urlInc = ${JSON.stringify(criteria.urlIncludes ?? null)};
  const href = location.href;
  if (urlInc && !href.includes(urlInc)) return { matched: false, url: href };
  if (sel) { try { if (!document.querySelector(sel)) return { matched: false, url: href }; } catch { return { matched: false, url: href }; } }
  if (text && !(document.body?.innerText || document.documentElement?.textContent || "").includes(text)) return { matched: false, url: href };
  return { matched: true, url: href };
})()`;

export const attachCdpDiagnostics = (
  cdp: CdpClient,
  consoleErrors: Array<PreviewConsoleEntry>,
  networkErrors: Array<PreviewNetworkError>,
  requestMethods: Map<string, string>,
  onUpdate: () => void,
  maxEntries = 100,
): ReadonlyArray<() => void> => {
  const pushErr = (text: string) => {
    pushBounded(
      consoleErrors,
      { level: "error", text, timestamp: new Date().toISOString() },
      maxEntries,
    );
    onUpdate();
  };
  return [
    cdp.on("Runtime.consoleAPICalled", (p) => {
      const type = typeof p.type === "string" ? p.type : "log";
      if (type === "error" || type === "assert")
        pushErr(formatCdpConsoleArgs(p.args) || `console.${type}`);
    }),
    cdp.on("Runtime.exceptionThrown", (p) => {
      const details = isRecord(p.exceptionDetails) ? p.exceptionDetails : undefined;
      const ex = details && isRecord(details.exception) ? details.exception : undefined;
      pushErr(
        (typeof ex?.description === "string" && ex.description) ||
          (typeof details?.text === "string" && details.text) ||
          "Uncaught runtime exception",
      );
    }),
    cdp.on("Network.requestWillBeSent", (p) => {
      const id = typeof p.requestId === "string" ? p.requestId : null;
      const req = isRecord(p.request) ? p.request : null;
      if (!id) return;
      requestMethods.set(id, typeof req?.method === "string" ? req.method : "GET");
      if (requestMethods.size > 500) {
        const oldest = requestMethods.keys().next().value;
        if (oldest !== undefined) requestMethods.delete(oldest);
      }
    }),
    cdp.on("Network.responseReceived", (p) => {
      const res = isRecord(p.response) ? p.response : null;
      const status = res && typeof res.status === "number" ? res.status : 0;
      if (!res || status < 400) return;
      const id = typeof p.requestId === "string" ? p.requestId : "";
      pushBounded(
        networkErrors,
        {
          url: typeof res.url === "string" ? res.url : "",
          method: requestMethods.get(id) ?? "GET",
          status,
          statusText: typeof res.statusText === "string" ? res.statusText : "",
          timestamp: new Date().toISOString(),
        },
        maxEntries,
      );
      onUpdate();
    }),
  ];
};

type ActionFailure = {
  readonly ok: false;
  readonly reason: "invalid" | "not-found";
  readonly detail: string;
};
type ActionOutcome = { readonly ok: true } | ActionFailure;

const dispatchMouse = async (
  cdp: CdpClient,
  x: number,
  y: number,
  click: boolean,
): Promise<void> => {
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  if (!click) return;
  for (const type of ["mousePressed", "mouseReleased"] as const) {
    await cdp.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
  }
};

const resolveCoords = async (
  page: CdpPageHandle,
  input: PreviewActionInput,
): Promise<{ readonly ok: true; readonly x: number; readonly y: number } | ActionFailure> => {
  if (input.locator || input.selector) {
    const res = await page.evaluate<{ found: boolean; x?: number; y?: number; error?: string }>(
      buildTargetResolveScript({ locator: input.locator, selector: input.selector }),
    );
    return res.found && res.x !== undefined && res.y !== undefined
      ? { ok: true, x: res.x, y: res.y }
      : { ok: false, reason: "not-found", detail: res.error ?? "Target element not found." };
  }
  if (input.x !== undefined && input.y !== undefined) return { ok: true, x: input.x, y: input.y };
  return {
    ok: false,
    reason: "invalid",
    detail: "Action requires 'locator', 'selector', or 'x' and 'y'.",
  };
};

const fail = (reason: "invalid" | "not-found", detail: string): ActionFailure => ({
  ok: false,
  reason,
  detail,
});

export const executePageAction = async (
  page: CdpPageHandle,
  input: PreviewActionInput,
): Promise<ActionOutcome> => {
  const focusIfTarget = async (): Promise<ActionFailure | null> => {
    if (!input.locator && !input.selector && (input.x === undefined || input.y === undefined))
      return null;
    const coords = await resolveCoords(page, input);
    if (!coords.ok) return coords;
    await dispatchMouse(page.cdp, coords.x, coords.y, true);
    return null;
  };
  switch (input.kind) {
    case "click":
    case "hover": {
      const coords = await resolveCoords(page, input);
      if (!coords.ok) return coords;
      await dispatchMouse(page.cdp, coords.x, coords.y, input.kind === "click");
      return { ok: true };
    }
    case "fill": {
      if (input.value === undefined) return fail("invalid", "'fill' requires 'value'.");
      if (!input.locator && !input.selector) {
        const err = await focusIfTarget();
        if (err) return err;
      }
      const res = await page.evaluate<{ ok: boolean; error?: string }>(
        buildFillScript({ locator: input.locator, selector: input.selector }, input.value),
      );
      return res.ok
        ? { ok: true }
        : fail(
            res.error?.includes("not found") ? "not-found" : "invalid",
            res.error ?? "Fill failed.",
          );
    }
    case "type": {
      if (input.value === undefined) return fail("invalid", "'type' requires 'value'.");
      const err = await focusIfTarget();
      if (err) return err;
      await page.cdp.send("Input.insertText", { text: input.value });
      return { ok: true };
    }
    case "press": {
      if (!input.key) return fail("invalid", "'press' requires 'key'.");
      const err = await focusIfTarget();
      if (err) return err;
      const spec = buildDomActionKeySpec(input.key);
      for (const type of ["keyDown", "keyUp"] as const) {
        await page.cdp.send("Input.dispatchKeyEvent", {
          type,
          key: spec.key,
          code: spec.code,
          windowsVirtualKeyCode: spec.windowsVirtualKeyCode,
          ...(type === "keyDown" && spec.text !== undefined ? { text: spec.text } : {}),
        });
      }
      return { ok: true };
    }
    case "scroll": {
      const res = await page.evaluate<{ ok: boolean; error?: string }>(
        buildScrollScript(
          { locator: input.locator, selector: input.selector },
          input.deltaY ?? 400,
        ),
      );
      return res.ok ? { ok: true } : fail("not-found", res.error ?? "Scroll target not found.");
    }
  }
};
