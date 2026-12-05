import { describe, expect, test } from "bun:test";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PlanModePill } from "../../../src/components/home/ComposerBottomBar.tsx";
import { ProjectPicker } from "../../../src/components/home/ComposerContextBar.tsx";
import { ComposerUploadStatus } from "../../../src/components/home/ComposerEmbedNode.tsx";
import { RuntimeModeChip } from "../../../src/components/home/RuntimeModeChip.tsx";

const onlyButton = (node: ReactNode) => {
  const buttons = renderToStaticMarkup(node).match(/<button[^>]*>/g) ?? [];
  expect(buttons).toHaveLength(1);

  return buttons[0] ?? "";
};

describe("Composer tray Tab order", () => {
  test("the Approvals toggle is in the Tab order in both modes", () => {
    for (const mode of ["approval-required", "auto"] as const) {
      const button = onlyButton(<RuntimeModeChip mode={mode} onChange={() => undefined} />);
      expect(button).toContain('tabindex="0"');
      expect(button).toContain("Approvals:");
    }
  });

  test("the Plan mode pill is in the Tab order with a focus ring", () => {
    const button = onlyButton(<PlanModePill onPlanOff={() => undefined} />);
    expect(button).toContain('tabindex="0"');
    expect(button).toContain("focus-visible:shadow-focus");
  });

  test("Add project is in the Tab order when no project is chosen", () => {
    const button = onlyButton(
      <ProjectPicker
        project={{
          projects: [],
          activeProject: null,
          onSelectProject: () => undefined,
          onAddProject: () => undefined,
        }}
      />,
    );
    expect(button).toContain('tabindex="0"');
  });

  test("Dismiss upload error is in the Tab order", () => {
    const button = onlyButton(
      <ComposerUploadStatus
        uploadingCount={0}
        uploadError="The image is too large"
        onDismissError={() => undefined}
      />,
    );
    expect(button).toContain('tabindex="0"');
  });
});
