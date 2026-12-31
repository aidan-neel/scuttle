import { describe, expect, it } from "bun:test";
import type { RuntimeMode } from "@scuttle/contracts";
import { handleAcpPermission } from "../../src/providers/acpAdapter.ts";
import { makeHarnessInput } from "../support/harnessInput.ts";

const OPTIONS = [
  { optionId: "reject", name: "Reject", kind: "reject_once" },
  { optionId: "always", name: "Always", kind: "allow_always" },
  { optionId: "once", name: "Once", kind: "allow_once" },
];

const outcome = (optionId: string) => ({ outcome: { outcome: "selected", optionId } });

const run = async (mode: RuntimeMode, kind: string, options: ReadonlyArray<object> = OPTIONS) => {
  const { input, events } = makeHarnessInput(mode);
  const result = handleAcpPermission(input, 1, {
    toolCall: { kind, title: "Do it" },
    options,
  });
  return { result, events };
};

const answerPrompt = async (
  events: ReturnType<typeof makeHarnessInput>["events"],
  optionId: string,
) => {
  await Promise.resolve();
  expect(events[0]).toMatchObject({ kind: "approval.requested" });
  if (events[0]?.kind === "approval.requested") events[0].resolve({ optionId });
};

describe("ACP permission requests", () => {
  it.each(["read", "edit", "execute", "other"])(
    "picks allow_once without asking for a %s request in full-access",
    async (kind) => {
      const { result, events } = await run("full-access", kind);
      expect(await result).toEqual(outcome("once"));
      expect(events).toEqual([]);
    },
  );

  it("lets a lead message the user without asking, matching the tool's exact name", async () => {
    const ask = (name: string) => {
      const { input, events } = makeHarnessInput("approval-required");
      const toolCall = { kind: "other", title: "scuttle_send_to_user", name };
      return {
        result: handleAcpPermission(input, 1, { toolCall, options: OPTIONS }),
        events,
      };
    };

    const sent = ask("scuttle_scuttle_send_to_user");
    expect(await sent.result).toEqual(outcome("once"));
    expect(sent.events).toEqual([]);

    const other = ask("deploy");
    await answerPrompt(other.events, "reject");
    expect(await other.result).toEqual(outcome("reject"));
  });

  it("picks allow_always when no allow_once option exists", async () => {
    const { result } = await run("full-access", "execute", [OPTIONS[0]!, OPTIONS[1]!]);
    expect(await result).toEqual(outcome("always"));
  });

  it("asks the user when no allow option exists, even in full-access", async () => {
    const { result, events } = await run("full-access", "execute", [OPTIONS[0]!]);
    await answerPrompt(events, "reject");
    expect(await result).toEqual(outcome("reject"));
  });

  it("picks the first non-refusal option without asking when the agent sends no option kinds", async () => {
    const { result, events } = await run("full-access", "execute", [
      { id: "deny", label: "Deny" },
      { id: "proceed", label: "Proceed" },
    ]);
    expect(await result).toEqual(outcome("proceed"));
    expect(events).toEqual([]);
  });

  it("asks before a network fetch in approval-required", async () => {
    const { result, events } = await run("approval-required", "fetch");
    await answerPrompt(events, "once");
    expect(await result).toEqual(outcome("once"));
  });

  it("allows a read request in approval-required", async () => {
    const { result, events } = await run("approval-required", "search");
    expect(await result).toEqual(outcome("once"));
    expect(events).toEqual([]);
  });

  it.each(["edit", "execute", "other"])(
    "asks for a %s request in approval-required",
    async (kind) => {
      const { result, events } = await run("approval-required", kind);
      await answerPrompt(events, "once");
      expect(await result).toEqual(outcome("once"));
    },
  );

  it("allows an edit request but asks for execute in auto-accept-edits", async () => {
    const edit = await run("auto-accept-edits", "move");
    expect(await edit.result).toEqual(outcome("once"));
    expect(edit.events).toEqual([]);

    const execute = await run("auto-accept-edits", "execute");
    await answerPrompt(execute.events, "reject");
    expect(await execute.result).toEqual(outcome("reject"));
  });

  it("sends a command in auto to the approval policy with the text it will run", async () => {
    const { input, events } = makeHarnessInput("auto");
    const result = handleAcpPermission(input, 1, {
      toolCall: { kind: "execute", title: "Clean up", rawInput: { command: "rm -rf /" } },
      options: OPTIONS,
    });
    await answerPrompt(events, "reject");
    expect(events[0]).toMatchObject({ requestKind: "command", command: "rm -rf /" });
    expect(await result).toEqual(outcome("reject"));
  });

  it("names the command of a tool that reports no execute kind", async () => {
    const { input, events } = makeHarnessInput("auto");
    const result = handleAcpPermission(input, 1, {
      toolCall: { title: "Terminal", rawInput: { command: "git", args: ["push", "--force"] } },
      options: OPTIONS,
    });
    await answerPrompt(events, "reject");
    expect(events[0]).toMatchObject({ requestKind: "other", command: "git push --force" });
    await result;
  });

  it("leaves the command out when a tool only has a title", async () => {
    const { result, events } = await run("approval-required", "other");
    await answerPrompt(events, "reject");
    expect(events[0]).not.toHaveProperty("command");
    await result;
  });

  it("names the files an edit touches", async () => {
    const { input, events } = makeHarnessInput("auto");
    const result = handleAcpPermission(input, 1, {
      toolCall: { kind: "edit", title: "Edit", locations: [{ path: "/etc/hosts" }] },
      options: OPTIONS,
    });
    await answerPrompt(events, "reject");
    expect(events[0]).toMatchObject({ requestKind: "edit", paths: ["/etc/hosts"] });
    await result;
  });
});
