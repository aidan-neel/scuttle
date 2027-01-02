import type { Database } from "bun:sqlite";
import * as NodePath from "node:path";
import type { ModelInstructionsProvider, ScuttleSkill } from "@scuttle/contracts";
import { readGlobalAgentContext } from "../agent/globalAgentContextStore.ts";
import { readModelInstructions } from "../agent/modelInstructionsStore.ts";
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
  catalog: ReadonlyArray<ScuttleSkill>,
): HarnessSyncSource => ({
  ...dirs,
  skills: collectHarnessSkills(
    dirs.personalDir,
    catalog
      .filter((skill) => skill.source === "external" || skill.importedFromAgent)
      .map(({ id, path }) => ({ id, source: NodePath.dirname(path) })),
  ),
  standards: readStandardsSync(db)
    ? { kind: "on", contentFor: (provider) => standardsContent(db, provider) }
    : { kind: "off" },
});
