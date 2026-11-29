import { Dialog } from "@base-ui/react/dialog";
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Button, buttonClass, resolveButtonTooltip } from "../../../src/components/ui/Button.tsx";
import {
  TOOLTIP_DELAY_MS,
  TOOLTIP_GROUP_TIMEOUT_MS,
  Tooltip,
  TooltipProvider,
} from "../../../src/components/ui/Tooltip.tsx";

describe("buttonClass cursor behavior", () => {
  test("uses cursor-pointer for interactive buttons and cursor-default when disabled", () => {
    const classes = buttonClass("secondary", "md");
    expect(classes).toContain("cursor-pointer");
    expect(classes).toContain("disabled:cursor-default");
    expect(classes).toContain("data-disabled:cursor-default");
    expect(classes.split(/\s+/)).not.toContain("cursor-default");
  });
});

describe("resolveButtonTooltip", () => {
  test("uses explicit tooltip, then title, then aria-label for icon buttons", () => {
    expect(
      resolveButtonTooltip({
        tooltip: "Custom hint",
        title: "Title text",
        ariaLabel: "Aria text",
        size: "icon",
      }),
    ).toBe("Custom hint");

    expect(
      resolveButtonTooltip({
        title: "Copy summary",
        ariaLabel: "Copy summary line for claude",
        size: "icon-sm",
      }),
    ).toBe("Copy summary");

    expect(
      resolveButtonTooltip({
        ariaLabel: "Collapse sidebar",
        size: "icon",
      }),
    ).toBe("Collapse sidebar");

    expect(
      resolveButtonTooltip({
        ariaLabel: "Refresh Git status",
        size: "icon-sm",
      }),
    ).toBe("Refresh Git status");
  });

  test("does not duplicate labels on text buttons unless title or tooltip is set, and honors opt-out", () => {
    expect(resolveButtonTooltip({ ariaLabel: "Save", size: "md" })).toBeNull();
    expect(resolveButtonTooltip({ title: "Save changes (Ctrl+S)", size: "md" })).toBe(
      "Save changes (Ctrl+S)",
    );
    expect(
      resolveButtonTooltip({
        tooltip: false,
        title: "Hidden",
        ariaLabel: "Hidden",
        size: "icon",
      }),
    ).toBeNull();
  });
});

describe("Button and Tooltip rendering", () => {
  test("uses a non-zero hover delay and strips native title when upgraded to a styled tooltip", () => {
    expect(TOOLTIP_DELAY_MS).toBeGreaterThan(0);
    expect(TOOLTIP_GROUP_TIMEOUT_MS).toBeGreaterThan(0);

    const html = renderToStaticMarkup(
      <TooltipProvider>
        <Button variant="ghost" size="icon" aria-label="Reload page" title="Reload">
          R
        </Button>
      </TooltipProvider>,
    );
    expect(html).toContain('aria-label="Reload page"');
    expect(html).toContain("cursor-pointer");
    expect(html).not.toContain('title="Reload"');
  });

  test("composes cleanly with Base UI Dialog.Close render prop and standalone Tooltip", () => {
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <Dialog.Root open>
          <Dialog.Close
            aria-label="Close dialog"
            render={<Button type="button" variant="ghost" size="icon" />}
          >
            X
          </Dialog.Close>
        </Dialog.Root>
        <Tooltip content="Standalone hint">
          <button type="button" aria-label="Standalone">
            S
          </button>
        </Tooltip>
      </TooltipProvider>,
    );
    expect(html).toContain('aria-label="Close dialog"');
    expect(html).toContain('aria-label="Standalone"');
  });
});
