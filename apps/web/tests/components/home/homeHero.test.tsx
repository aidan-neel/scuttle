import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { HomeHero } from "../../../src/components/home/HomeHero.tsx";
import { makeAgent } from "../../support/workspaceFixtures.ts";

const LEAD = makeAgent("lead", "lead-thread", { name: "Moss" });

const heroMarkup = () =>
  renderToStaticMarkup(
    <HomeHero leadAgent={LEAD} agents={[LEAD]} onSelectLead={() => undefined} />,
  );

describe("HomeHero", () => {
  test("asks What’s next? as the page heading, with no control inside the sentence", () => {
    const heading = /<h1[^>]*>(.*?)<\/h1>/s.exec(heroMarkup())?.[1];

    expect(heading).toBe("What’s next?");
  });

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
