import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { DialogBody, DialogFooter } from "../../../src/components/ui/DialogShell.tsx";

const classAttr = (html: string, tag: string) =>
  new RegExp(`<${tag} class="([^"]*)"`).exec(html)?.[1]?.split(" ") ?? [];

describe("DialogBody", () => {
  test("is the shrinkable scroll region and keeps the footer outside it", () => {
    const html = renderToStaticMarkup(
      <>
        <DialogBody>
          <p>Rows</p>
        </DialogBody>
        <DialogFooter>Save</DialogFooter>
      </>,
    );

    expect(classAttr(html, "div")).toEqual(
      expect.arrayContaining(["min-h-0", "flex-1", "overflow-y-auto"]),
    );
    expect(classAttr(html, "footer")).toContain("shrink-0");
    expect(html).toMatch(/^<div[^>]*><p>Rows<\/p><\/div><footer/);
  });
});
