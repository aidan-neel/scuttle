import { describe, expect, test } from "bun:test";
import type { AgentDelegation } from "@scuttle/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { SubagentGlyph } from "../../../src/components/thread/SubagentGlyph.tsx";

const glyph = (status: AgentDelegation["status"] | undefined, label = "Status") =>
  renderToStaticMarkup(<SubagentGlyph status={status} label={label} className="size-3" />);

describe("SubagentGlyph", () => {
  test("marks a canceled worker with its own labeled icon, not the finished worker's circle", () => {
    const canceled = glyph("canceled", "Canceled");

    expect(canceled).not.toBe(glyph("completed"));
    expect(canceled).toContain('aria-label="Canceled"');
    expect(glyph("completed")).toContain('aria-hidden="true"');
  });

  test("keeps the hollow circle for every other settled worker", () => {
    expect(glyph("failed")).toBe(glyph("completed"));
    expect(glyph("needs_review")).toBe(glyph("completed"));
    expect(glyph(undefined)).toBe(glyph("completed"));
  });

  test("spins while the worker is active", () => {
    expect(glyph("running", "Running")).not.toBe(glyph("completed"));
    expect(glyph("running", "Running")).toContain("Running");
  });
});
