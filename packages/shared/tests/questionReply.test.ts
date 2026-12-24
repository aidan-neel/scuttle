import { describe, expect, test } from "bun:test";
import { splitQuestionReply } from "../src/questionReply.ts";

describe("splitQuestionReply", () => {
  test("keeps a reply without a note whole", () => {
    expect(splitQuestionReply(" Use port 4100. ")).toEqual({ answer: "Use port 4100." });
  });

  test("takes every note out of the answer", () => {
    expect(
      splitQuestionReply(
        "<user_note>PR 12 merged.</user_note>\nUse port 4100.\n<user_note>\nMain is red.\n</user_note>",
      ),
    ).toEqual({ answer: "Use port 4100.", userNote: "PR 12 merged.\n\nMain is red." });
  });

  test("never leaves an unclosed note in the answer", () => {
    expect(splitQuestionReply("Use port 4100.\n<user_note>Main is red.")).toEqual({
      answer: "Use port 4100.",
      userNote: "Main is red.",
    });
  });

  test("drops an empty note and keeps a tag that is only mentioned", () => {
    expect(splitQuestionReply("Done.<user_note> </user_note>")).toEqual({ answer: "Done." });
    expect(splitQuestionReply("Strip the `<user_note>` tag.")).toEqual({
      answer: "Strip the `<user_note>` tag.",
    });
  });
});
