import { describe, expect, test } from "bun:test";
import { formatQuestionAnswers, isQuestionAnswers } from "../src/questionAnswers.ts";
import { isThreadBusy } from "../src/threadBusy.ts";

const deploy = {
  questions: [
    { id: "env", question: "Where to? " },
    { id: "flags", question: "Which flags?" },
  ],
  answers: { env: "Prod", flags: ["Canary", "Metrics"] },
};
const notify = { questions: [{ id: "q1", question: "Tell the team?" }], dismissed: true };

describe("question answers", () => {
  test("puts each answer under its question", () => {
    expect(formatQuestionAnswers([deploy, notify])).toBe(
      "Where to?\nProd\n\nWhich flags?\nCanary, Metrics\n\nTell the team?\nSkipped",
    );
  });

  test("calls a question without an answer skipped", () => {
    expect(formatQuestionAnswers([{ ...deploy, answers: { flags: [] } }])).toBe(
      "Where to?\nSkipped\n\nWhich flags?\nSkipped",
    );
  });

  test("recognizes a message made only of answers", () => {
    const message = formatQuestionAnswers([deploy, notify]);
    expect(isQuestionAnswers(message, [deploy, notify])).toBe(true);
    expect(isQuestionAnswers(formatQuestionAnswers([notify]), [deploy, notify])).toBe(true);
    expect(isQuestionAnswers(`${message}\n\nThanks`, [deploy, notify])).toBe(false);
    expect(isQuestionAnswers("", [deploy])).toBe(false);
    expect(isQuestionAnswers("Ship it", [])).toBe(false);
  });
});

test("a thread whose turn ended is free while its question waits", () => {
  expect(isThreadBusy({ kind: "running" })).toBe(true);
  expect(isThreadBusy({ kind: "needs-input" })).toBe(true);
  expect(isThreadBusy({ kind: "needs-input", turnEnded: true })).toBe(false);
  expect(isThreadBusy({ kind: "idle" })).toBe(false);
});
