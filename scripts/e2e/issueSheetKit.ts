import { js } from "./scenarioKit.ts";

const ISSUE_SHEET = "[data-issue-sheet]";

/** The sheet slides in on a spring, so a click or hover before it rests lands where it used to be. */
export const issueSheetSettled = `(() => {
  const panel = document.querySelector(${js(`${ISSUE_SHEET} > div`)});
  return panel !== null && getComputedStyle(panel).transform === "none";
})()`;
