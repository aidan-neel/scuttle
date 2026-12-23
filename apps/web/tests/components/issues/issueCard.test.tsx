import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { AgentIssue } from "@scuttle/contracts";
import { AgentId, AgentIssueId } from "@scuttle/shared/ids";
import { renderToStaticMarkup } from "react-dom/server";
import { IssueCard } from "../../../src/components/issues/IssueCard.tsx";
import { makeAgent, TEST_TIME } from "../../support/workspaceFixtures.ts";

const LONG_NAME = "Scuttle L13 Sandbox Longer Name";

const ISSUE: AgentIssue = {
  id: AgentIssueId.make("issue-1"),
  agentId: AgentId.make("sandbox"),
  key: "SCUT-1",
  title: "L13 CRUD issue",
  description: "",
  state: "backlog",
  priority: "normal",
  assignee: { kind: "unassigned" },
  createdBy: "user",
  labels: [],
  createdAt: TEST_TIME,
  updatedAt: TEST_TIME,
};

beforeAll(() => GlobalRegistrator.register());

afterAll(() => GlobalRegistrator.unregister());

const renderCard = () => {
  const html = renderToStaticMarkup(
    <IssueCard
      issue={ISSUE}
      agent={makeAgent("sandbox", "t-sandbox", { name: LONG_NAME })}
      assigneeAgent={undefined}
      selected={false}
      onSelect={() => {}}
      onDragStart={() => {}}
    />,
  );

  return new DOMParser().parseFromString(html, "text/html");
};

describe("IssueCard header", () => {
  test("renders the issue title prominently with two-line clamping", () => {
    const doc = renderCard();
    const title = [...doc.querySelectorAll("p")].find((el) =>
      el.textContent?.includes(ISSUE.title),
    );
    expect(title).toBeDefined();
    expect(title?.className.split(/\s+/)).toEqual(expect.arrayContaining(["line-clamp-2"]));
  });

  test("shows the agent avatar with the full bot name as tooltip", () => {
    const doc = renderCard();
    const avatarWrap = doc.querySelector(`[title="Assigned to ${LONG_NAME}"]`);
    expect(avatarWrap).not.toBeNull();
  });

  test("stretches the header row to the padded card width so WebKit 18 draws the ellipsis", () => {
    const card = renderCard().querySelector("[data-issue-card]");
    if (!card) throw new Error("No issue card in the rendered markup");

    expect(card.className.split(/\s+/)).toEqual(
      expect.arrayContaining(["flex-col", "items-stretch"]),
    );
  });
});
