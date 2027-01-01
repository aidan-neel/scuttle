import {
  DEFAULT_EXTERNAL_SKILL_CHECK_HOURS,
  type ExternalSkillActivation,
  MAX_EXTERNAL_SKILL_CHECK_HOURS,
} from "@scuttle/contracts";
import { checkIntervalLabel } from "@/lib/externalSkills.ts";

export const ACTIVATION_OPTIONS: ReadonlyArray<{
  readonly value: ExternalSkillActivation;
  readonly label: string;
}> = [
  { value: "slash", label: "Slash command" },
  { value: "always", label: "Always on" },
];

const CHECK_HOURS = [
  1,
  6,
  DEFAULT_EXTERNAL_SKILL_CHECK_HOURS,
  24 * 7,
  MAX_EXTERNAL_SKILL_CHECK_HOURS,
];

/** Includes `current` even when it is not a preset, since the API accepts any whole hour. */
export const checkIntervalOptions = (current: number) =>
  [...new Set([...CHECK_HOURS, current])]
    .toSorted((a, b) => a - b)
    .map((hours) => ({ value: String(hours), label: checkIntervalLabel(hours) }));
