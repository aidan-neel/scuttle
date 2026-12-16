import { describe, expect, it } from "bun:test";
import type { ModelSelection, ModelTierConfig } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import {
  collapseModelStackEdits,
  formatModelStackNotice,
  type ModelStackEdit,
} from "../../src/services/modelStackDiff.ts";

const model = (slug: string): ModelSelection => ({
  providerId: ProviderId.make("claude"),
  providerKind: "claude",
  model: slug,
});

const A = model("a");
const B = model("b");
const C = model("c");

const tiers = (
  before: ModelTierConfig,
  after: ModelTierConfig,
  scope: "global" | "project" | "agent" = "global",
): ModelStackEdit => ({ kind: "tiers", scope, before, after });

describe("collapseModelStackEdits", () => {
  it("turns a run of edits into one old -> new line per role", () => {
    const sections = collapseModelStackEdits([
      tiers({ medium: A }, { medium: B }),
      tiers({ medium: B }, { medium: C }),
      tiers({ medium: C }, { medium: C, high: A }),
    ]);
    expect(sections).toEqual([
      { label: "Global", lines: ["medium: claude/a -> claude/c", "high: not set -> claude/a"] },
    ]);
  });

  it("shows nothing when a role is changed and changed back", () => {
    expect(
      collapseModelStackEdits([
        tiers({ medium: A }, { medium: B }),
        tiers({ medium: B }, { medium: A }),
        { kind: "enabled", before: true, after: false },
        { kind: "enabled", before: false, after: true },
      ]),
    ).toEqual([]);
  });

  it("shows only the final seat list after many panel and council edits", () => {
    const edits: ModelStackEdit[] = [];
    let panel: ReadonlyArray<ModelSelection> = [A];
    for (const next of [[A, B], [A, B, C], [B, C], [B], [B, C]]) {
      edits.push(tiers({ panel: [...panel] }, { panel: next }));
      panel = next;
    }
    edits.push(tiers({ panel: [...panel] }, { panel: [...panel], council: [C] }));
    edits.push(tiers({ panel: [...panel], council: [C] }, { panel: [...panel] }));
    expect(collapseModelStackEdits(edits)).toEqual([
      { label: "Global", lines: ["panel is now: claude/b, claude/c"] },
    ]);
  });

  it("keeps each scope's net change apart and reports the stack switch first", () => {
    expect(
      collapseModelStackEdits([
        tiers({}, { medium: A }, "agent"),
        { kind: "enabled", before: false, after: true },
        tiers({ medium: B }, { medium: C }, "project"),
        tiers({ panel: [A] }, {}),
      ]),
    ).toEqual([
      { label: "Model stack", lines: ["turned on"] },
      { label: "Global", lines: ["panel is now: no seats"] },
      { label: "This project", lines: ["medium: claude/b -> claude/c"] },
      { label: "This agent", lines: ["medium: not set -> claude/a"] },
    ]);
  });

  it("makes turning the model stack off explicit and keeps it first when tiers also change", () => {
    const sections = collapseModelStackEdits([
      tiers({ medium: A }, { medium: B }),
      { kind: "enabled", before: true, after: false },
    ]);
    expect(sections).toEqual([
      { label: "Model stack", lines: ["turned off"] },
      { label: "Global", lines: ["medium: claude/a -> claude/b"] },
    ]);
    const notice = formatModelStackNotice(sections);
    expect(notice).toContain("The user turned the model stack OFF, so");
    expect(notice).toContain("role-tier model mappings no longer apply");
    expect(notice).toContain(
      "every delegated worker now runs on the agent's own model unless explicitly overridden",
    );
    expect(notice).toContain("must ignore earlier role-tier mappings from previous turns");
    expect(notice.indexOf("Model stack:\n- turned off")).toBeLessThan(notice.indexOf("Global:"));
  });
});
