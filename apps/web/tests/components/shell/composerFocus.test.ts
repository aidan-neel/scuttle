import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import {
  agentComposerId,
  COMPOSER_ID,
  composerIdForHref,
  focusComposerWhenNavigated,
  threadComposerId,
} from "../../../src/components/shell/composerIds.ts";
import { focusWhenMounted } from "../../../src/lib/editorReturnFocus.ts";

beforeAll(() => GlobalRegistrator.register());

afterAll(() => GlobalRegistrator.unregister());

afterEach(() => {
  document.body.innerHTML = "";
});

const mountComposer = (id: string) => {
  const composer = document.createElement("textarea");
  composer.id = id;
  document.body.append(composer);
  document.body.focus();
  return composer;
};

describe("composer id for a settings return page", () => {
  test.each([
    ["/", COMPOSER_ID],
    ["/threads/worker", threadComposerId("worker")],
    ["/threads/worker?turnId=t2", threadComposerId("worker")],
    ["/issues?issue=QA-7#activity", COMPOSER_ID],
    ["/bots/ag-1", agentComposerId("ag-1")],
    ["/bots/ag-1?turnId=t2", agentComposerId("ag-1")],
  ])("%s focuses %s", (href, expected) => {
    expect(composerIdForHref(href)).toBe(expected);
  });
});

describe("focus after leaving Settings", () => {
  test("moves focus from the body to the composer of the page Settings returns to", () => {
    const composer = mountComposer(COMPOSER_ID);

    focusWhenMounted(composerIdForHref("/"));

    expect(document.activeElement).toBe(composer);
  });

  test("moves focus to the bot composer when Settings returns to a bot", () => {
    const composer = mountComposer(agentComposerId("ag-1"));

    focusWhenMounted(composerIdForHref("/bots/ag-1"));

    expect(document.activeElement).toBe(composer);
  });
});

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

describe("focus after leaving Settings when the page drops it", () => {
  test("focuses the composer again on the next frame after the new page drops focus", async () => {
    const composer = mountComposer(COMPOSER_ID);

    focusWhenMounted(COMPOSER_ID);
    composer.blur();
    await nextFrame();

    expect(document.activeElement).toBe(composer);
  });

  test("focuses a composer that mounts after the navigation starts", async () => {
    focusWhenMounted(COMPOSER_ID);
    await nextFrame();
    const composer = mountComposer(COMPOSER_ID);
    await nextFrame();

    expect(document.activeElement).toBe(composer);
  });

  test("stops once the reader presses somewhere on the page", async () => {
    const composer = mountComposer(COMPOSER_ID);

    focusWhenMounted(COMPOSER_ID);
    window.dispatchEvent(new Event("pointerdown"));
    composer.blur();
    await nextFrame();

    expect(document.activeElement).toBe(document.body);
  });
});

describe("focus after choosing a project in ⌘K", () => {
  test("focuses the Home composer once the navigation settles", async () => {
    const composer = mountComposer(COMPOSER_ID);

    await focusComposerWhenNavigated(Promise.resolve());

    expect(document.activeElement).toBe(composer);
  });

  test("does not throw when no composer is mounted yet", async () => {
    await focusComposerWhenNavigated(Promise.resolve());

    expect(document.activeElement).toBe(document.body);
  });
});
