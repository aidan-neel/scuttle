import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { App } from "../src/App.tsx";
import {
  downloadUrl,
  INSTALL_COMMANDS,
  installTargetFor,
  PLATFORMS,
  RELEASES_URL,
  VERSION,
} from "../src/lib/download.ts";

for (const platform of PLATFORMS) {
  test(`hero and install section both target ${platform}`, () => {
    const html = renderToStaticMarkup(<App platform={platform} />);
    expect(html.split(`href="${downloadUrl(platform)}"`)).toHaveLength(3);
    expect(html).toContain(INSTALL_COMMANDS[installTargetFor(platform)].command);
    expect(html).toContain(`href="${RELEASES_URL}"`);
    expect(html).toContain('id="download"');
  });
}

test("the still demo exposes the final result and navigation without autoplay", () => {
  const html = renderToStaticMarkup(<App platform="macos" />);
  expect(html).toContain("Checks passed");
  expect(html).toContain('aria-label="Demo playback"');
  expect(html).not.toContain("Pause demo");
  for (const stage of ["Dispatch", "Worktrees", "Diff", "Pull request"]) {
    expect(html).toContain(stage);
  }
});

test("feature examples, release numbers and download have section headings", () => {
  const html = renderToStaticMarkup(<App platform="linux" />);
  for (const title of [
    "agents",
    "workers",
    "worktrees",
    "issues",
    "model-stack",
    "numbers",
    "download",
  ]) {
    expect(html).toContain(`scuttle/${title}</h2>`);
  }
  expect(html).toContain(`<td>${VERSION}</td>`);
  expect(html).toContain(`<td>${PLATFORMS.length}</td>`);
});
