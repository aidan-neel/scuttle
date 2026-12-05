/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { ThreadId } from "@scuttle/shared/ids";
import { crewBotNames } from "../../../src/components/agents/crewModel.ts";
import { keyResolver, linkifyText } from "../../../src/components/thread/entityLinks.ts";

const resolve = keyResolver([], [{ key: "SCUT-14", childThreadId: "t14" }]);
const names = [
  { name: "Nap Nori", threadId: "nori" },
  { name: "Pip", threadId: "pip" },
];

const linked = (text: string, userPlainText = false) =>
  linkifyText(text, resolve, { names, userPlainText }).flatMap((segment) =>
    segment.kind === "entity" && segment.ref.kind === "thread"
      ? [`${segment.text}->${segment.ref.threadId}${segment.named === true ? " (named)" : ""}`]
      : [],
  );

describe("worker bot names in a reply", () => {
  test("a bot's full name links to its worker thread", () => {
    expect(linked("On it: Nap Nori takes the bench, Pip looks at the sort.")).toEqual([
      "Nap Nori->nori (named)",
      "Pip->pip (named)",
    ]);
  });

  test("a name inside a longer word stays plain text", () => {
    expect(linked("Pipeline is green and Pippa is out.")).toEqual([]);
  });

  test("names and keys link together in one sentence", () => {
    expect(linked("Pip handed SCUT-14 a fix.")).toEqual(["Pip->pip (named)", "SCUT-14->t14"]);
  });

  test("a possessive still links the name", () => {
    expect(linked("Pip's test passed.")).toEqual(["Pip->pip (named)"]);
  });

  test("names in the user's own plain text stay unlinked", () => {
    expect(linked("ask Pip about it", true)).toEqual([]);
  });
});

describe("crewBotNames", () => {
  test("lists only the delegations whose worker thread is a bot", () => {
    const agents = [{ name: "Nap Nori", primaryThreadId: ThreadId.make("nori") }];
    const delegations = [
      { childThreadId: ThreadId.make("nori") },
      { childThreadId: ThreadId.make("plain") },
    ];
    expect(crewBotNames(delegations, agents)).toEqual([{ name: "Nap Nori", threadId: "nori" }]);
  });
});
