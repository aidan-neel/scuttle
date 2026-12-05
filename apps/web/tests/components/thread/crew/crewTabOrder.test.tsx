import { describe, expect, test } from "bun:test";
import { deriveBotAvatar } from "@scuttle/shared/botAvatar";
import { ThreadId } from "@scuttle/shared/ids";
import { renderToStaticMarkup } from "react-dom/server";
import { WaitingLine } from "../../../../src/components/thread/WaitingLine.tsx";
import { CrewToggle } from "../../../../src/components/thread/crew/CrewDock.tsx";
import { RailRow } from "../../../../src/components/thread/crew/CrewRailRow.tsx";
import { CrewTape } from "../../../../src/components/thread/crew/CrewTape.tsx";
import type { CrewMember } from "../../../../src/components/thread/crew/useCrew.ts";
import type { Presence } from "../../../../src/lib/livePresence.ts";

const buttonsOf = (html: string) => html.match(/<button[^>]*>/g) ?? [];

const expectTabbable = (buttons: ReadonlyArray<string>, count: number) => {
  expect(buttons).toHaveLength(count);
  for (const button of buttons) {
    expect(button).toContain('tabindex="0"');
    expect(button).toContain("focus-visible:shadow-focus");
  }
};

const stopped: Presence = {
  kind: "settled",
  phrase: "Stopped",
  detail: "worked for 9s",
  since: null,
  tone: "default",
  watchQuiet: false,
};

const worker: CrewMember = {
  delegationId: "delegation-scut-3",
  childThreadId: ThreadId.make("scut-3"),
  name: "SCUT-3",
  status: "running",
  createdAt: "2026-12-05T00:00:00.000Z",
  avatar: deriveBotAvatar("scut-3"),
  avatarSeed: "scut-3",
  isBot: false,
  brief: "Count to 120",
};

describe("Crew rail Tab order", () => {
  test("a worker row's name and status are both in the Tab order with a focus ring", () => {
    const html = renderToStaticMarkup(
      <RailRow
        name="SCUT-3"
        avatar={deriveBotAvatar("scut-3")}
        seed="scut-3"
        presence={stopped}
        selected={false}
        done={false}
        onSelect={() => undefined}
        onOpen={() => undefined}
      />,
    );
    expectTabbable(buttonsOf(html), 2);
  });

  test("every Activity filter is in the Tab order with a focus ring", () => {
    const html = renderToStaticMarkup(
      <CrewTape tape={[]} byThread={new Map()} actors={new Map()} />,
    );
    expectTabbable(buttonsOf(html), 3);
  });
});

describe("Crew dock Tab order", () => {
  test("Stop all workers is in the Tab order with a focus ring", () => {
    const html = renderToStaticMarkup(
      <WaitingLine
        waiting={{ running: [], asking: [] }}
        returnFocusId="composer-lead"
        onStop={() => undefined}
      />,
    );
    expectTabbable(buttonsOf(html), 1);
  });

  test("the crew collapse toggle is in the Tab order with a focus ring", () => {
    const html = renderToStaticMarkup(
      <CrewToggle members={[worker]} expanded onToggle={() => undefined} />,
    );
    expectTabbable(buttonsOf(html), 1);
  });
});
