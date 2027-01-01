import type { AgentMemory } from "@scuttle/contracts";

export interface CaptainStarter {
  readonly name: string;
  readonly description?: string | undefined;
  readonly instructionsMd?: string | undefined;
  readonly legacyMemories?:
    | readonly (string | Pick<AgentMemory, "title" | "content">)[]
    | undefined;
}

export const captainDirectories = ["skills", "reports", "pages", "handoffs"];

export function captainTemplates(input: CaptainStarter) {
  const memories = input.legacyMemories?.map((memory) =>
    typeof memory === "string" ? memory : `### ${memory.title}\n\n${memory.content}`,
  );
  return {
    "AGENTS.md":
      [
        `# ${input.name}`,
        input.description,
        input.instructionsMd,
        "## Operating rules",
        "Act on routine, reversible steps. Use Needs you for missing decisions or irreversible actions.",
        "Split independent work by outcome. Give each file one owner. Verify the combined result.",
        "Record decisions in NOTES.md and update DIGEST.md when status changes.",
      ]
        .filter(Boolean)
        .join("\n\n") + "\n",
    "CREW.md":
      "# Crew rules\n\nStay within your assignment. Coordinate shared edits with the Captain. Report blockers, changes and test results.\n",
    "NOTES.md":
      [
        "# Notes",
        "## Working plan",
        "## Active decisions",
        ...(memories?.length ? ["## Memories", ...memories] : []),
      ].join("\n\n") + "\n",
    "DIGEST.md": `# ${input.name}\n\nReady for work.\n`,
  };
}
