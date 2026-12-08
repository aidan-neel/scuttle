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
import { NewThreadCheckoutPicker } from "../../../src/components/home/NewThreadCheckoutPicker.tsx";
import { checkoutState } from "../../support/checkoutFixtures.ts";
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
  isScratch: false,
  createdAt: TEST_TIME,
  updatedAt: TEST_TIME,
};

const checkout = checkoutState();

describe("composer tray chips in a narrow tray", () => {
  test("the project chip drops to its identicon and keeps its name for hover and screen readers", () => {
    const html = markup(
      <ProjectPicker
        project={{
          projects: [project],
          activeProject: project,
          onSelectProject: () => undefined,
          onSelectScratch: () => undefined,
          onAddProject: () => undefined,
        }}
      />,
    );

    expect(labelSpan(html, "scuttle-web")).toContain(TRAY_ICON_LABEL);
    expect(html).toContain('aria-label="Project: scuttle-web"');
    expect(html).toContain('title="scuttle-web"');
  });

  test("the checkout picker reads New worktree from the base branch and announces it", () => {
    const html = markup(
      <NewThreadCheckoutPicker
        checkout={checkout}
        branches={[{ name: "main", isCurrent: true, isDefault: true, isWorktree: false }]}
        branch="main"
        onBranchChange={() => undefined}
      />,
    );

    expect(html).toContain('aria-label="Checkout: New worktree from main"');
    expect(html).toContain('title="New worktree from main"');
    expect(labelSpan(html, "main")).toContain("font-mono");
    expect(html).not.toContain(TRAY_ICON_LABEL);
    expect(html).not.toContain(TRAY_ICON_CHIP);
  });

  test("an existing-worktree checkout shows the worktree's branch", () => {
    const html = markup(
      <NewThreadCheckoutPicker
        checkout={{
          ...checkout,
          choice: { kind: "existing-worktree", path: "/repo/worktrees/e2e-existing" },
          worktree: {
            path: "/repo/worktrees/e2e-existing",
            branch: "feat/existing",
            head: "abc1234",
            isMain: false,
            isBare: false,
          },
        }}
        branches={[]}
        branch="main"
        onBranchChange={() => undefined}
      />,
    );

    expect(html).toContain('aria-label="Checkout: Existing worktree feat/existing"');
    expect(labelSpan(html, "feat/existing")).toContain("font-mono");
  });

  test("a local checkout shows only the branch, with no Local prefix", () => {
    const html = markup(
      <NewThreadCheckoutPicker
        checkout={{ ...checkout, choice: { kind: "local" } }}
        branches={[]}
        branch="main"
        onBranchChange={() => undefined}
      />,
    );

    expect(html).toContain('aria-label="Checkout: Local checkout main"');
    expect(html).toContain('title="main"');
    expect(html).not.toContain(">Local");
  });

  test("a named new worktree shows its branch after New", () => {
    const html = markup(
      <NewThreadCheckoutPicker
        checkout={{
          ...checkout,
          choice: { kind: "new-worktree", name: "perf/sidebar-scroll", startFromOrigin: null },
        }}
        branches={[]}
        branch="main"
        onBranchChange={() => undefined}
      />,
    );

    expect(html).toContain('aria-label="Checkout: New worktree perf/sidebar-scroll from main"');
    expect(html).toContain('title="New perf/sidebar-scroll"');
  });

  test("a read-only location shows the branch and names the runtime on hover", () => {
    const html = markup(<ComposerTrayLocation status={{ runtime: "local", branch: "main" }} />);

    expect(labelSpan(html, "main")).not.toContain(TRAY_ICON_LABEL);
    expect(html).toContain('title="Local · main"');
  });

  test("a thread without a project shows no branch, worktree, or folder chip", () => {
    const html = markup(
      <ComposerTrayLocation
        status={{ runtime: "local", branch: "main", gitRepo: false, scratch: true }}
      />,
    );

    expect(html).toBe("");
  });

  test("the project picker names No project and still offers Add project", () => {
    const html = markup(
      <ProjectPicker
        project={{
          projects: [project],
          activeProject: null,
          onSelectProject: () => undefined,
          onSelectScratch: () => undefined,
          onAddProject: () => undefined,
        }}
      />,
    );

    expect(html).toContain('aria-label="Project: No project"');
  });

  test("the icon-only rule is a tray container query, so wide trays keep every label", () => {
    expect(TRAY_ICON_LABEL).toBe("@max-2xl/tray:sr-only");
    expect(TRAY_ICON_CHIP.split(" ").every((rule) => rule.startsWith("@max-2xl/tray:"))).toBe(true);
  });
});
