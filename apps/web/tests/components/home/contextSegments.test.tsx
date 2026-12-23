import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import * as motion from "motion/react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { ContextSegments } from "../../../src/components/home/ContextSegments.tsx";
import {
  type ComposerContextUsage,
  estimateContextUsage,
} from "../../../src/components/home/contextUsage.ts";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";

type ClientModule = typeof import("react-dom/client");

let client: ClientModule;
let root: Root | null = null;

beforeAll(async () => {
  motion.MotionGlobalConfig.skipAnimations = true;
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  motion.MotionGlobalConfig.skipAnimations = false;
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const render = async (usage: ComposerContextUsage) => {
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () =>
    root?.render(
      <ContextSegments segments={usage.segments} budgetTokens={usage.compactAtTokens} />,
    ),
  );

  return {
    rows: [...container.querySelectorAll("li")].map((item) => item.textContent ?? ""),
    bars: [...container.querySelectorAll<HTMLElement>("div > span")].map((bar) => bar.style.width),
  };
};

const breakdownUsage = estimateContextUsage({
  turns: [],
  model: "claude-sonnet-5-5",
  lastUsage: {
    inputTokens: 2,
    outputTokens: 100,
    cacheReadTokens: 41_898,
    contextBreakdown: {
      system: 30_000,
      tools: 6_500,
      rules: 1_200,
      skills: 800,
      mcp: 2_500,
      environment: 900,
      conversation: 100,
      unattributed: 0,
    },
  },
});

describe("ContextSegments", () => {
  test("lists all eight categories with their token counts from the server breakdown", async () => {
    const { rows } = await render(breakdownUsage);

    expect(rows).toEqual([
      "System prompt30K",
      "Tools & activities6.5K",
      "Rules1.2K",
      "Skills800",
      "MCP tools2.5K",
      "Environment900",
      "Conversation100",
      "Unattributed0",
    ]);
  });

  test("keeps a zero-token category visible so the bar and legend stay stable", async () => {
    const { rows } = await render({
      ...breakdownUsage,
      segments: breakdownUsage.segments.map((segment) =>
        segment.key === "skills" ? { ...segment, tokens: 0 } : segment,
      ),
    });

    expect(rows).toContain("Skills0");
    expect(rows).toHaveLength(8);
  });

  test("falls back to the three estimated categories for usage stored without a breakdown", async () => {
    const { rows } = await render(
      estimateContextUsage({
        turns: [],
        model: "claude-sonnet-5-5",
        lastUsage: { inputTokens: 10_000, outputTokens: 500 },
      }),
    );

    expect(rows.map((row) => row.replace(/[\d.]+K?$/, ""))).toEqual([
      "System prompt",
      "Tools & activities",
      "Conversation",
    ]);
  });

  test("draws one bar slice per non-zero category, sized against the compact budget", async () => {
    const { bars } = await render(breakdownUsage);

    expect(bars).toHaveLength(7);
    expect(bars[0]).toBe("7.5%");
    expect(bars[6]).toBe("0.025%");
  });
});
