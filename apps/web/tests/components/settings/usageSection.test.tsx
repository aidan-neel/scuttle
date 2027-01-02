import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { act } from "react";
import type { Root } from "react-dom/client";
import { SAMPLE_USAGE_REPORT } from "../../../src/components/settings/usage/sampleUsage.ts";

type ClientModule = typeof import("react-dom/client");
type SectionModule = typeof import("../../../src/components/settings/UsageSection.tsx");

const realFetch = globalThis.fetch;
let client: ClientModule;
let section: SectionModule;
let root: Root | null = null;
let requests: Array<string> = [];

const answerUsage = async (input: RequestInfo | URL): Promise<Response> => {
  const url = new URL(input instanceof Request ? input.url : String(input), "http://localhost");
  requests.push(`${url.pathname}${url.search}`);

  return Response.json({
    ...SAMPLE_USAGE_REPORT,
    range: url.searchParams.get("range"),
    provider: url.searchParams.get("provider"),
  });
};

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  Reflect.set(globalThis, "fetch", answerUsage);
  client = await import("react-dom/client");
  section = await import("../../../src/components/settings/UsageSection.tsx");
});

beforeEach(() => {
  requests = [];
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
  Reflect.set(globalThis, "fetch", realFetch);
});

const settle = async () => {
  for (let task = 0; task < 5; task += 1) {
    await act(async () => {
      await new Promise<void>((resolve) => setImmediate(resolve));
    });
  }
};

const renderSection = async () => {
  const host = document.createElement("div");
  document.body.append(host);
  await act(async () => {
    root = client.createRoot(host);
    root.render(<section.UsageSection />);
  });
  await settle();

  return host;
};

const pick = async (host: HTMLElement, group: string, option: string) => {
  const radio = [
    ...host.querySelectorAll<HTMLElement>(`[aria-label="${group}"] [role="radio"]`),
  ].find((candidate) => candidate.textContent === option);
  if (radio === undefined) throw new Error(`No "${option}" in "${group}"`);
  await act(async () => radio.click());
  await settle();
};

const providerNames = (host: HTMLElement) =>
  [...host.querySelectorAll('[aria-label^="Show only "]')].map((row) =>
    row.getAttribute("aria-label")?.replace("Show only ", ""),
  );

const chart = (host: HTMLElement) => {
  const slider = host.querySelector<HTMLElement>('[role="slider"]');
  if (slider === null) throw new Error("The usage chart did not render");
  return slider;
};

const press = (element: HTMLElement, key: string) =>
  act(async () => {
    element.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });

describe("UsageSection", () => {
  test("loads the last 7 days of cost first", async () => {
    const host = await renderSection();

    expect(requests).toEqual(["/api/usage?range=7d&provider=all&progressive=1"]);
    expect(host.textContent).toContain("$1,240.50");
    expect(host.textContent).toContain("Estimated cost of 148 sessions");
    expect(host.textContent).toContain("Claude Opus 5.5");
    expect(host.textContent).not.toContain("claude-opus-5-5");
  });

  test("asks for the range that was picked", async () => {
    const host = await renderSection();
    await pick(host, "Time range", "24h");
    expect(requests.at(-1)).toBe("/api/usage?range=24h&provider=all&progressive=1");
    await pick(host, "Time range", "30d");

    expect(requests.at(-1)).toBe("/api/usage?range=30d&provider=all&progressive=1");
  });

  test("switches between cost and tokens without asking the server again", async () => {
    const host = await renderSection();
    const before = requests.length;
    await pick(host, "Measure", "Tokens");

    expect(requests).toHaveLength(before);
    expect(host.textContent).toContain("Tokens across 148 sessions");
    expect(chart(host).getAttribute("aria-label")).toBe("Tokens over time");
  });

  test("picking a provider row filters the page to it", async () => {
    const host = await renderSection();
    expect(providerNames(host)[0]).toBe("Claude Code");

    const row = host.querySelector<HTMLElement>('[aria-label="Show only Claude Code"]');
    await act(async () => row?.click());
    await settle();

    expect(requests.at(-1)).toBe("/api/usage?range=7d&provider=claude&progressive=1");
    expect(providerNames(host)).toEqual([]);
  });

  test("reads the chart one day at a time from the keyboard", async () => {
    const host = await renderSection();
    const { series } = SAMPLE_USAGE_REPORT;
    const slider = chart(host);
    expect(slider.getAttribute("aria-valuetext")).toStartWith(series.at(-1)?.label ?? "?");

    await press(slider, "ArrowLeft");
    expect(slider.getAttribute("aria-valuetext")).toStartWith(series.at(-2)?.label ?? "?");

    await press(slider, "Home");
    expect(slider.getAttribute("aria-valuetext")).toStartWith(series[0]?.label ?? "?");
  });
});
