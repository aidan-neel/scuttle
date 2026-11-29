import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Button, shouldMorphWidth } from "../../../src/components/ui/Button.tsx";

describe("shouldMorphWidth", () => {
  test("morphs labeled buttons by default", () => {
    expect(shouldMorphWidth({ morphWidth: true, size: "sm" })).toBe(true);
    expect(shouldMorphWidth({ morphWidth: true, size: "dialog", className: "px-3.5" })).toBe(true);
  });

  test("skips icon buttons, opted-out buttons, and buttons that fill their container", () => {
    expect(shouldMorphWidth({ morphWidth: true, size: "icon" })).toBe(false);
    expect(shouldMorphWidth({ morphWidth: true, size: "icon-sm" })).toBe(false);
    expect(shouldMorphWidth({ morphWidth: false, size: "md" })).toBe(false);
    expect(shouldMorphWidth({ morphWidth: true, size: "md", className: "w-full" })).toBe(false);
    expect(shouldMorphWidth({ morphWidth: true, size: "md", className: "mt-1 flex-1" })).toBe(
      false,
    );
    expect(
      shouldMorphWidth({ morphWidth: true, size: "md", className: "justify-between gap-2" }),
    ).toBe(false);
  });
});

describe("Button markup", () => {
  test("wraps labeled content in a measuring span without a fixed width on first render", () => {
    const html = renderToStaticMarkup(<Button size="sm">Update</Button>);
    expect(html).toContain("gap-[inherit]");
    expect(html).toContain(">Update</span>");
    expect(html).not.toContain("width:");
  });

  test("renders icon buttons without the morph wrapper", () => {
    const html = renderToStaticMarkup(
      <Button size="icon-sm" aria-label="Refresh">
        <svg />
      </Button>,
    );
    expect(html).not.toContain("gap-[inherit]");
  });
});
