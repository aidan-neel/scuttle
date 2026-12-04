import { expect, test } from "bun:test";
import type { ThreadSearchMatch } from "@scuttle/contracts";
import { ProjectId, ThreadId } from "@scuttle/shared/ids";
import { renderToStaticMarkup } from "react-dom/server";
import { SearchMessagePreview } from "../../../src/components/shell/SearchMessagePreview.tsx";

const match: ThreadSearchMatch = {
  threadId: ThreadId.make("worker"),
  threadTitle: "Build changes",
  projectId: ProjectId.make("scuttle"),
  projectName: "Scuttle",
  branch: "main",
  providerKind: "claude",
  role: "user",
  snippet: "Then the build passed.",
  matchedAt: "2026-11-30T10:00:00.000Z",
};

test("highlights a whole word without highlighting the same letters in another word", () => {
  const html = renderToStaticMarkup(<SearchMessagePreview match={match} query="The" />);

  expect(html).toContain("<span>Then </span>");
  expect(html.match(/<mark[^>]*>the<\/mark>/g)).toHaveLength(1);
});

test("labels the result by the author of the matched message", () => {
  for (const [override, author] of [
    [{ origin: "agent" }, "Agent"],
    [{ origin: "system" }, "Scuttle"],
    [{}, "You"],
    [{ role: "assistant", origin: "agent" }, "Assistant"],
  ] as const) {
    const html = renderToStaticMarkup(
      <SearchMessagePreview match={{ ...match, ...override }} query="the" />,
    );

    expect(html).toContain(`>${author}</span>`);
  }
});

test("names the bot when its reply matches", () => {
  const html = renderToStaticMarkup(
    <SearchMessagePreview match={{ ...match, role: "assistant" }} query="the" botName="Captain" />,
  );

  expect(html).toContain(">Captain</span>");
});

test("names the parent bot on a worker brief or steer instead of You or Agent", () => {
  const html = renderToStaticMarkup(
    <SearchMessagePreview
      match={{ ...match, origin: "agent", authorName: "Sivir Builder" }}
      query="the"
    />,
  );

  expect(html).toContain(">Sivir Builder</span>");
  expect(html).not.toContain(">You</span>");
  expect(html).not.toContain(">Agent</span>");
});
