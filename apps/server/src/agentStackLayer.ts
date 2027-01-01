import * as Layer from "effect/Layer";
import * as ModelInstructionsService from "./services/agent/ModelInstructionsService.ts";
import * as ExternalSkillsService from "./services/skills/ExternalSkillsService.ts";
import * as SkillsHubService from "./services/skills/SkillsHubService.ts";

/** Everything behind the Agent stack workspace: instructions, Git-backed skills and harness sync. */
export const makeAgentStackLayer = (options: ExternalSkillsService.ExternalSkillsServiceOptions) =>
  Layer.mergeAll(
    ModelInstructionsService.layer,
    ExternalSkillsService.layer(options),
    SkillsHubService.layer(),
  );
