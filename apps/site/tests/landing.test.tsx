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
    expect(html).toContain("Install from terminal");
    expect(html).toContain(VERSION);
  });
}

test("the still demo exposes the final result and navigation without autoplay", () => {
  const html = renderToStaticMarkup(<HeroDemo />);
  expect(html).toContain('data-mark="pull-request"');
  expect(html).toContain('aria-label="Demo playback"');
  expect(html).not.toContain("Pause demo");
  for (const stage of [
    "Dispatch",
    "Worktrees",
    "Diff",
    "Pull request",
    "export-api",
    "export-ui",
    "#48 opened",
  ]) {
    expect(html).toContain(stage);
  }
});

test("numbered paths share one hero with a classic fallback", () => {
  for (const [path, layout] of [
    ["/", "classic"],
    ["/1", "classic"],
    ["/2", "center"],
    ["/3/", "compact"],
    ["/4", "split"],
    ["/other", "classic"],
  ] as const) {
    const html = renderToStaticMarkup(<App platform="linux" path={path} />);
    expect(html).toContain(`class="landing ${layout}"`);
    expect(html).toContain("Bring your own harness");
    expect(html).toContain("with Bots.");
    expect(html).toContain(`<b>${PLATFORMS.length}</b> platforms`);
  }
});
