import type {
  CaptainAvatar,
  CaptainFacet,
  CaptainLimits,
  ModelSelection,
  UpdateCaptainRequest,
} from "@scuttle/contracts";
import * as Equal from "effect/Equal";

export const DESCRIPTION_MAX = 140;
const ALIAS = /^@?[a-z0-9][a-z0-9_-]*$/i;
const WHOLE = /^\d{1,6}$/;
const MONEY = /^\d{1,7}(\.\d{1,2})?$/;

/** A Captain's settings as the person edits them, with every typed value still as text. */
export interface CaptainDraft {
  readonly name: string;
  readonly avatar: CaptainAvatar;
  readonly description: string;
  readonly alias: string;
  readonly visibility: CaptainFacet["visibility"];
  readonly budget: string;
  readonly turns: string;
  readonly crew: string;
  readonly allowedModels: ReadonlyArray<ModelSelection>;
  readonly models: CaptainFacet["defaultModelStack"];
  readonly checkIn: number | null;
}

type DraftField = keyof CaptainDraft;

export interface DraftReview {
  readonly changed: boolean;
  readonly invalid: ReadonlySet<DraftField>;
  readonly patch: UpdateCaptainRequest;
}

const numberText = (value: number | null) => (value === null ? "" : String(value));
const textNumber = (text: string) => (text === "" ? null : Number(text));

export const draftOf = (captain: CaptainFacet): CaptainDraft => ({
  name: captain.name,
  avatar: captain.avatar,
  description: captain.description ?? "",
  alias: captain.alias === null ? "" : `@${captain.alias}`,
  visibility: captain.visibility,
  budget: numberText(captain.limits.maxBudgetUsd),
  turns: numberText(captain.limits.maxTurns),
  crew: String(captain.limits.maxConcurrentCrew),
  allowedModels: captain.limits.allowedModels,
  models: captain.defaultModelStack,
  checkIn: captain.checkInIntervalMinutes,
});

const tidy = (draft: CaptainDraft): CaptainDraft => {
  const alias = draft.alias.trim().replace(/^@/, "");
  return {
    ...draft,
    name: draft.name.trim(),
    description: draft.description.trim(),
    alias: alias === "" ? "" : `@${alias}`,
    budget: draft.budget.trim(),
    turns: draft.turns.trim(),
    crew: draft.crew.trim(),
  };
};

const ACCEPTS: Partial<Record<DraftField, (draft: CaptainDraft) => boolean>> = {
  name: ({ name }) => name !== "",
  description: ({ description }) => description.length <= DESCRIPTION_MAX,
  alias: ({ alias }) => alias === "" || ALIAS.test(alias),
  budget: ({ budget }) => budget === "" || MONEY.test(budget),
  turns: ({ turns }) => turns === "" || WHOLE.test(turns),
  crew: ({ crew }) => WHOLE.test(crew),
};

/** What saving the draft would change. Only changed fields are checked and sent. */
export const reviewDraft = (draft: CaptainDraft, captain: CaptainFacet): DraftReview => {
  const next = tidy(draft);
  const saved = draftOf(captain);
  const differs = (field: DraftField) => !Equal.equals(next[field], saved[field]);

  const fields = Object.keys(saved).filter((key): key is DraftField => key in next);
  const changed = fields.filter(differs);
  const limits: CaptainLimits = {
    maxBudgetUsd: textNumber(next.budget),
    maxTurns: textNumber(next.turns),
    maxConcurrentCrew: Number(next.crew),
    allowedModels: next.allowedModels,
  };
  const limitsChanged = (["budget", "turns", "crew", "allowedModels"] as const).some(differs);

  return {
    changed: changed.length > 0,
    invalid: new Set(changed.filter((field) => ACCEPTS[field]?.(next) === false)),
    patch: {
      ...(differs("name") ? { name: next.name } : {}),
      ...(differs("avatar") ? { avatar: next.avatar } : {}),
      ...(differs("description") ? { description: next.description || null } : {}),
      ...(differs("alias") ? { alias: next.alias.slice(1) || null } : {}),
      ...(differs("visibility") ? { visibility: next.visibility } : {}),
      ...(limitsChanged ? { limits } : {}),
      ...(differs("models") ? { defaultModelStack: next.models } : {}),
      ...(differs("checkIn") ? { checkInIntervalMinutes: next.checkIn } : {}),
    },
  };
};
