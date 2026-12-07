import { describe, expect, test } from "bun:test";
import type { Project } from "@scuttle/contracts";
import { ProjectId } from "@scuttle/shared/ids";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  ProjectPicker,
  TRAY_ICON_CHIP,
  TRAY_ICON_LABEL,
} from "../../../src/components/home/ComposerContextBar.tsx";
import { ComposerTrayLocation } from "../../../src/components/home/ComposerTrayLocation.tsx";
import {
  NewThreadCheckoutControls,
  type useNewThreadCheckout,
} from "../../../src/components/home/NewThreadCheckout.tsx";
import { RuntimeModeChip } from "../../../src/components/home/RuntimeModeChip.tsx";
import { TEST_TIME } from "../../support/workspaceFixtures.ts";

const markup = (node: ReactNode) => renderToStaticMarkup(node);

const labelSpan = (html: string, text: string) => {
  const match = new RegExp(`<span[^>]*>${text}</span>`).exec(html);
  if (match === null) throw new Error(`No label span reads ${text}.`);

  return match[0];
};

const project: Project = {
  id: ProjectId.make("project-1"),
  name: "scuttle-web",
  path: "/repo/scuttle-web",
  defaultBranch: "main",
  isGitRepo: true,
  createdAt: TEST_TIME,
  updatedAt: TEST_TIME,
};

const checkout: ReturnType<typeof useNewThreadCheckout> = {
  mode: "new-worktree",
  setMode: () => undefined,
  worktrees: [],
  loadingWorktrees: false,
  worktree: null,
  setWorktreePath: () => undefined,
  fields: () => ({ runtime: "worktree", branch: "main" }),
};

describe("composer tray chips in a narrow tray", () => {
  test("the project chip drops to its identicon and keeps its name for hover and screen readers", () => {
    const html = markup(
      <ProjectPicker
        project={{
          projects: [project],
          activeProject: project,
          onSelectProject: () => undefined,
          onAddProject: () => undefined,
        }}
      />,
    );

    expect(labelSpan(html, "scuttle-web")).toContain(TRAY_ICON_LABEL);
    expect(html).toContain('aria-label="Project: scuttle-web"');
    expect(html).toContain('title="scuttle-web"');
  });

  test("the checkout chip drops to its icon while the branch keeps its name", () => {
    const html = markup(
      <NewThreadCheckoutControls
        checkout={checkout}
        branches={[{ name: "main", isCurrent: true, isDefault: true, isWorktree: false }]}
        branch="main"
        onBranchChange={() => undefined}
      />,
    );

    expect(labelSpan(html, "New worktree")).toContain(TRAY_ICON_LABEL);
    expect(html).toContain('aria-label="Checkout: New worktree"');
    expect(html).toContain('title="New worktree"');
    expect(html).toContain(TRAY_ICON_CHIP);
    expect(labelSpan(html, "main")).not.toContain(TRAY_ICON_LABEL);
  });

  test("the approvals chip drops to its icon and keeps its accessible name", () => {
    const html = markup(<RuntimeModeChip mode="auto" onChange={() => undefined} />);

    expect(labelSpan(html, "Auto")).toContain(TRAY_ICON_LABEL);
    expect(html).toContain('aria-label="Approvals: Auto"');
  });

  test("a read-only runtime label keeps its text for screen readers and hover", () => {
    const html = markup(<ComposerTrayLocation status={{ runtime: "local" }} />);

    expect(labelSpan(html, "Local")).toContain(TRAY_ICON_LABEL);
    expect(html).toContain('title="Local"');
  });

  test("the icon-only rule is a tray container query, so wide trays keep every label", () => {
    expect(TRAY_ICON_LABEL).toBe("@max-2xl/tray:sr-only");
    expect(TRAY_ICON_CHIP.split(" ").every((rule) => rule.startsWith("@max-2xl/tray:"))).toBe(true);
  });
});
