import { describe, expect, test } from "bun:test";
import type { AgentIssuePriority } from "@scuttle/contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  ISSUE_PRIORITY_META,
  ISSUE_PRIORITY_ORDER,
} from "../../../src/components/issues/issueMeta.ts";

const markup = (priority: AgentIssuePriority) =>
  renderToStaticMarkup(createElement(ISSUE_PRIORITY_META[priority].icon));

const bars = (priority: AgentIssuePriority) => markup(priority).match(/<rect[^>]*>/g) ?? [];
const filledBars = (priority: AgentIssuePriority) =>
  bars(priority).filter((bar) => !bar.includes("opacity"));

describe("Issue priority icons", () => {
  test("every priority draws its own shape", () => {
    expect(new Set(ISSUE_PRIORITY_ORDER.map(markup)).size).toBe(ISSUE_PRIORITY_ORDER.length);
  });

  test("the signal bars fill as the priority rises", () => {
    expect(filledBars("low")).toHaveLength(1);
    expect(filledBars("normal")).toHaveLength(2);
    expect(filledBars("high")).toHaveLength(3);
    for (const priority of ["low", "normal", "high"] as const) {
      expect(bars(priority)).toHaveLength(3);
    }
  });

  test("only urgent and high carry a color", () => {
    expect(ISSUE_PRIORITY_META.urgent.iconClass).toBe("text-danger");
    expect(ISSUE_PRIORITY_META.high.iconClass).toBe("text-priority-high");
    for (const priority of ["normal", "low", "none"] as const) {
      expect(ISSUE_PRIORITY_META[priority].iconClass).toStartWith("text-fg");
    }
  });
});
