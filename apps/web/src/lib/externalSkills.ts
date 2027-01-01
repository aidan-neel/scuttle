import { createScuttleAgentStackApi, describeApiError } from "@scuttle/client-runtime";
import type {
  AddExternalSkillInput,
  ExternalSkill,
  ExternalSkillList,
  UpdateExternalSkillInput,
} from "@scuttle/contracts";
import { useEffect, useState } from "react";

const api = createScuttleAgentStackApi();

const HOURS_PER_DAY = 24;

/** Which skill an action failed on, so its message shows with that skill and no other. */
interface ExternalSkillFailure {
  readonly id: string;
  readonly message: string;
}

const upsert = (skills: ExternalSkillList, next: ExternalSkill): ExternalSkillList => [
  ...skills.filter((skill) => skill.id !== next.id),
  next,
];

export const needsAttention = (skill: ExternalSkill): boolean => skill.state.kind !== "current";

export const shortCommit = (commit: string): string => commit.slice(0, 7);

const LOCAL_PATH = /^(?:\/|[a-z]:[/\\])/i;

/**
 * `https://github.com/acme/notes.git` reads as `acme/notes`; other hosts keep their name, and a
 * repository on this machine reads as its folder.
 */
export const repositoryLabel = (repoUrl: string): string => {
  if (LOCAL_PATH.test(repoUrl))
    return repoUrl.split(/[/\\]/).findLast((part) => part !== "") ?? repoUrl;
  return repoUrl
    .replace(/^https:\/\/(?:github\.com\/)?/, "")
    .replace(/^git@([^:]+):/, "$1/")
    .replace(/\.git$/, "");
};

export const checkIntervalLabel = (hours: number): string => {
  if (hours === 1) return "Every hour";
  if (hours < HOURS_PER_DAY) return `Every ${hours} hours`;
  const days = Math.round(hours / HOURS_PER_DAY);
  if (days === 1) return "Every day";
  return days === 7 ? "Every week" : `Every ${days} days`;
};

/** `version` changes whenever the skill catalog does, which may be a background update landing. */
export function useExternalSkills(version: unknown) {
  const [skills, setSkills] = useState<ExternalSkillList>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [failure, setFailure] = useState<ExternalSkillFailure | null>(null);

  useEffect(() => {
    let live = true;
    api.listExternalSkills().then(
      (next) => {
        if (!live) return;
        setSkills(next);
        setLoadError(null);
      },
      (cause: unknown) => {
        if (live) setLoadError(describeApiError(cause, "Could not load skills from Git."));
      },
    );
    return () => {
      live = false;
    };
  }, [version]);

  /** A refused action often means the checkout changed on disk, so its state is read again. */
  const reloadQuietly = () => api.listExternalSkills().then(setSkills, () => {});

  const run = async (id: string, action: () => Promise<ExternalSkill>, fallback: string) => {
    setBusyId(id);
    setFailure(null);
    try {
      const next = await action();
      setSkills((current) => upsert(current, next));
    } catch (cause: unknown) {
      setFailure({ id, message: describeApiError(cause, fallback) });
      await reloadQuietly();
    } finally {
      setBusyId(null);
    }
  };

  return {
    skills,
    loadError,
    busyId,
    failure,
    /** Rejects when the repository cannot be added, so the dialog can keep its fields. */
    add: async (input: AddExternalSkillInput): Promise<ExternalSkill> => {
      const added = await api.addExternalSkill(input);
      setSkills((current) => upsert(current, added));
      return added;
    },
    update: (id: string, input: UpdateExternalSkillInput) =>
      run(id, () => api.updateExternalSkill(id, input), "Could not save the change."),
    check: (id: string) =>
      run(id, () => api.checkExternalSkill(id), "Could not check for updates."),
    movePin: (id: string) =>
      run(id, () => api.checkExternalSkill(id, { force: true }), "Could not update the skill."),
    /** Rejects when the checkout could not be deleted, so the confirm dialog stays open. */
    remove: async (id: string, options: { readonly force: boolean }) => {
      try {
        setSkills(await api.removeExternalSkill(id, options));
      } catch (cause: unknown) {
        await reloadQuietly();
        throw cause;
      }
    },
  };
}

export type ExternalSkillActions = ReturnType<typeof useExternalSkills>;
