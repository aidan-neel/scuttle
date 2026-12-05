import { prNumberLabel } from "@/components/thread/entityLinks.ts";
import type { PullRequestEntry } from "./pullRequestGroups.ts";

export const repoName = (entry: PullRequestEntry): string =>
  entry.repo.split("/").at(-1) ?? entry.projectName;

export const numberLabel = (entry: PullRequestEntry): string =>
  prNumberLabel({ forge: entry.forge, number: entry.pull.number });

export const repoNumberLabel = (entry: PullRequestEntry): string =>
  `${repoName(entry)}${numberLabel(entry)}`;

const searchFields = (entry: PullRequestEntry): ReadonlyArray<string> => [
  entry.pull.title,
  entry.pull.author ?? "",
  entry.projectName,
  `${entry.repo}${numberLabel(entry)}`,
  repoNumberLabel(entry),
];

export const matchesPullQuery = (entry: PullRequestEntry, query: string): boolean => {
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) return true;

  return searchFields(entry).some((field) => field.toLowerCase().includes(needle));
};
