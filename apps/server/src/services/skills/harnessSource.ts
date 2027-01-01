import type { Database } from "bun:sqlite";
import type { ModelInstructionsProvider } from "@scuttle/contracts";
import { readGlobalAgentContext } from "../agent/globalAgentContextStore.ts";
import { readModelInstructions } from "../agent/modelInstructionsStore.ts";
import { listExternalSkillRecords } from "./externalSkillStore.ts";
import { collectHarnessSkills } from "./harnessSkills.ts";
import type { HarnessSyncSource } from "./harnessSync.ts";
import { readStandardsSync } from "./skillsHubStore.ts";

const standardsContent = (db: Database, provider: ModelInstructionsProvider | null): string => {
  const instructions = provider === null ? null : readModelInstructions(db, provider);
  const sections = [
    readGlobalAgentContext(db).content,
    instructions?.enabled === true ? instructions.content : "",
  ];

  return sections
    .map((section) => section.trim())
    .filter((section) => section.length > 0)
    .join("\n\n");
};

/** Everything a harness should hold, read from Scuttle's current state. */
export const readHarnessSyncSource = (
  db: Database,
  dirs: { readonly personalDir: string; readonly homeDir: string },
): HarnessSyncSource => ({
  ...dirs,
  skills: collectHarnessSkills(
    dirs.personalDir,
    listExternalSkillRecords(db).map(({ id, checkoutPath }) => ({ id, source: checkoutPath })),
  ),
  standards: readStandardsSync(db)
    ? { kind: "on", contentFor: (provider) => standardsContent(db, provider) }
    : { kind: "off" },
});
