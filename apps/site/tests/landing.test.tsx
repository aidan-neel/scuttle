import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { App } from "../src/App";
import { ProductWindow } from "../src/components/ProductWindow";
import { type Answer, pipAfter } from "../src/lib/crew";
import { downloadUrl } from "../src/lib/download";

const renderWindow = (answer: Answer) =>
  renderToStaticMarkup(
    <ProductWindow pip={pipAfter(answer)} answer={answer} onAnswer={() => undefined} />,
  );

describe("landing page", () => {
  test.each([
    ["windows", "Download for Windows"],
    ["macos", "Download for macOS"],
    ["linux", "Download for Linux"],
  ] as const)("offers the %s installer to a visitor on that platform", (platform, label) => {
    const page = renderToStaticMarkup(<App platform={platform} />);

    const shownLabels = [...page.matchAll(/<span aria-hidden="false">.*?(Download for \w+)</g)];
    expect(shownLabels.map(([, text]) => text)).toEqual([label]);
    expect(page).toContain(`href="${downloadUrl(platform)}"`);
  });
});

describe("product window", () => {
  test("asks for an answer while Pip is waiting", () => {
    const window = renderWindow("waiting");

    expect(window).toContain("Needs your OK");
    expect(window).toContain("Skip</button>");
    expect(window).toContain("Allow</button>");
  });

  test.each([
    ["allowed", "Running 500 reconnects"],
    ["skipped", "Standing by"],
  ] as const)("shows what Pip does once the run is %s", (answer, doing) => {
    const window = renderWindow(answer);

    expect(window).toContain(doing);
    expect(window).not.toContain("</button>");
    expect(window).not.toContain("data-attention");
  });
});
