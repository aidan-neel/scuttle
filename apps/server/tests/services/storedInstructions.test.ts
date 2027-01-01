import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import {
  defaultInstructionsMd,
  orchestratorInstructionsMd,
} from "../../src/services/agent/agentPrompts.ts";
import { readAgentByPrimaryThreadId } from "../../src/services/agent/agentStore.ts";
import { upgradeStoredInstructions } from "../../src/services/agent/storedInstructions.ts";
import { setup, wrap } from "../contextScan/agentFixture.ts";
import {
  FIRST_VOICE_PROFILE,
  V0_9_7_MASTER_PROFILE,
  V0_9_7_PROFILE,
} from "../support/retiredInstructions.ts";

const OWNER = {
  kind: "lead",
  name: "Moss",
  projectName: "demo",
  projectPath: "/tmp/demo",
} as const;
const CURRENT = defaultInstructionsMd("Moss", "demo", "/tmp/demo");

const misreadAsWindows1252 = (text: string): string =>
  new TextDecoder("windows-1252").decode(new TextEncoder().encode(text));

const store = (db: Database, instructionsMd: string) =>
  db.run("UPDATE agents SET instructions_md = ?", [instructionsMd]);

describe("stored default instructions", () => {
  it.each([
    ["the first voice rules", FIRST_VOICE_PROFILE],
    ["v0.9.7", V0_9_7_PROFILE],
    ["a wrong encoding", misreadAsWindows1252(V0_9_7_PROFILE)],
    ["a wrong encoding with plain quotes", V0_9_7_PROFILE.replaceAll("\u2013", '\u00e2\u20ac"')],
  ])("become the current default when they come from %s", (_source, stored) => {
    expect(stored).not.toBe(CURRENT);
    expect(upgradeStoredInstructions(stored, OWNER)).toBe(CURRENT);
  });

  it("are recognized with Windows line ends", () => {
    const stored = V0_9_7_PROFILE.replaceAll("\n", "\r\n");

    expect(upgradeStoredInstructions(stored, OWNER).replaceAll("\r\n", "\n")).toBe(CURRENT);
  });

  it("become the current orchestrator default for an orchestrator", () => {
    expect(
      upgradeStoredInstructions(V0_9_7_MASTER_PROFILE, { ...OWNER, kind: "orchestrator" }),
    ).toBe(orchestratorInstructionsMd("Moss"));
  });

  it("replace the introduction the built-in Scuttle agent was stored with", () => {
    const current = orchestratorInstructionsMd("Moss");
    const stored = current.replace(
      "a Scuttle orchestrator",
      "the default master Scuttle orchestrator",
    );

    expect(upgradeStoredInstructions(stored, { ...OWNER, kind: "orchestrator" })).toBe(current);
  });

  it("stay as they are when they already match the current default", () => {
    expect(upgradeStoredInstructions(CURRENT, OWNER)).toBe(CURRENT);
  });

  it("give way around a section the user added, which stays word for word", () => {
    const added = "## House Rules\n- Answer in Spanish.  \n- Write 2\u20133 long reports.";

    expect(upgradeStoredInstructions(`${V0_9_7_PROFILE}\n\n${added}`, OWNER)).toBe(
      `${CURRENT}\n\n${added}`,
    );
  });

  it("keep a default section the user edited", () => {
    const edited = V0_9_7_PROFILE.replace("2. **Delegate by default**", "2. **Ask me first**");
    const section = /## How You Work\n[\s\S]*?(?=## Live Browser)/.exec(edited)![0];

    const upgraded = upgradeStoredInstructions(edited, OWNER);

    expect(upgraded).toContain(section);
    expect(upgraded).toContain("- **Profile**: A purpose is optional");
  });

  it("keep a title and introduction the user wrote", () => {
    const intro = "# Moss\n\nYou are **Moss**, the release captain for **demo** (`/tmp/demo`).\n\n";
    const stored = intro + V0_9_7_PROFILE.slice(V0_9_7_PROFILE.indexOf("## How You Work"));

    expect(upgradeStoredInstructions(stored, OWNER)).toBe(
      intro + CURRENT.slice(CURRENT.indexOf("## Live Browser")),
    );
  });

  it.each(["", "Check every change.", "# Notes\n\n## How You Work\nSlowly."])(
    "leave a profile the user wrote alone: %p",
    (stored) => {
      expect(upgradeStoredInstructions(stored, OWNER)).toBe(stored);
    },
  );

  it("reach an existing agent's profile and its next session", () => {
    const env = setup("claude");
    store(env.db, V0_9_7_PROFILE);

    const agent = readAgentByPrimaryThreadId(env.db, env.thread.id)!;
    const { prompt } = wrap(env, undefined);
    env.db.close();

    expect(agent.instructionsMd).toBe(defaultInstructionsMd("Demo", "demo", "/tmp/demo"));
    expect(prompt).not.toContain("How You Work");
    expect(prompt).toContain("End each turn with one message");
  });
});
