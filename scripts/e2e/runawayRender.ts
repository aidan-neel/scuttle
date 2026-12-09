import type { Page } from "./cdpDriver.ts";

const RUNAWAY =
  /Maximum update depth exceeded|Too many re-renders|Minified React error #(185|301)\b/;

/** React's render-loop guards, logged at any console level or thrown, in dev or production builds. */
export const runawayRenders = (page: Page): ReadonlyArray<string> =>
  [...page.diagnostics.console.map((entry) => entry.text), ...page.diagnostics.pageErrors]
    .filter((text) => RUNAWAY.test(text))
    .map((text) => text.slice(0, 240));
