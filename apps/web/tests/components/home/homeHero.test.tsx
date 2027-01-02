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

  test("keeps the lead switcher beside the heading", () => {
    const markup = renderToStaticMarkup(
      <HomeHero
        leadAgent={LEAD}
        agents={[LEAD, makeAgent("second", "second-thread")]}
        onSelectLead={() => undefined}
      />,
    );
    expect(markup).toContain("Lead agent: Moss");
    expect(markup).not.toContain("data-home-medallions");
  });
});
