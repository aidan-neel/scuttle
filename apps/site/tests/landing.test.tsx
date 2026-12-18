import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { App } from "../src/App.tsx";
import HeroDemo from "../src/components/demo/HeroDemo.tsx";
import { downloadUrl, INSTALLERS, PLATFORMS, RELEASES_URL, VERSION } from "../src/lib/download.ts";

for (const platform of PLATFORMS) {
  test(`platform picker and installer target ${platform}`, () => {
    const html = renderToStaticMarkup(<App platform={platform} />);
    expect(html.split(`href="${downloadUrl(platform)}"`)).toHaveLength(2);
    expect(html).toContain(INSTALLERS[platform].label);
    expect(html).toContain(`href="${RELEASES_URL}"`);
    expect(html).toContain('id="download"');
    expect(html).toContain('role="combobox"');
    expect(html).not.toContain("Install from terminal");
    expect(html).toContain(VERSION);
  });
}

test("the still demo shows the finished pull request without autoplay controls", () => {
  const html = renderToStaticMarkup(<HeroDemo />);
  expect(html).toContain('data-mark="pull-request"');
  expect(html).not.toContain("Pause demo");
  expect(html).not.toContain('role="tablist"');
  for (const stage of [
    "Export orders as CSV",
    "SCUT-12 and SCUT-13 finished",
    "Worked for",
    "<b>#48</b>",
  ]) {
    expect(html).toContain(stage);
  }
});

test("the hero leads with Bots and ends at the demo with no numbers strip", () => {
  const html = renderToStaticMarkup(<App platform="linux" />);
  expect(html).toContain('class="landing"');
  expect(html).toContain("Bring your own harness");
  expect(html).toContain("with Bots.");
  expect(html).not.toContain("<footer");
});
