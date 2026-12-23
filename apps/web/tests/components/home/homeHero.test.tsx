import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { HomeHero } from "../../../src/components/home/HomeHero.tsx";
import type { NewThreadCheckoutState } from "../../../src/components/home/NewThreadCheckout.tsx";
import { makeAgent } from "../../support/workspaceFixtures.ts";

const LEAD = makeAgent("lead", "lead-thread", { name: "Moss" });

const CHECKOUT: NewThreadCheckoutState = {
  choice: { kind: "local" },
  choose: () => undefined,
  worktrees: [],
  loadingWorktrees: false,
  refreshWorktrees: () => undefined,
  reloadWorktrees: () => undefined,
  worktree: null,
  fields: (branch) => ({ runtime: "local", branch }),
};

const heroMarkup = () =>
  renderToStaticMarkup(
    <HomeHero
      leadAgent={LEAD}
      agents={[LEAD]}
      onSelectLead={() => undefined}
      projects={[]}
      activeProject={null}
      checkout={CHECKOUT}
      onSelectProject={() => undefined}
      onSelectScratch={() => undefined}
      onAddProject={() => undefined}
    />,
  );

describe("HomeHero", () => {
  test("flanks the lead's face with two decorative medallions a side", () => {
    const groups = heroMarkup().match(
      /<div aria-hidden="true" data-home-medallions="".*?<\/div>/gs,
    );

    expect(groups).toHaveLength(2);
    for (const group of groups ?? []) {
      expect(group.match(/<svg/g)).toHaveLength(2);
      expect(group).not.toMatch(/<button|<a |tabindex/i);
    }
  });
});
