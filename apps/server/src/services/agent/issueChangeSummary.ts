export interface IssueDetails {
  readonly title: string;
  readonly description: string;
  readonly labels: ReadonlyArray<string>;
  readonly dueDate?: string | undefined;
  readonly relatedIssueId?: string | undefined;
  readonly externalUrl?: string | undefined;
  readonly prNumber?: number | undefined;
}

const labelList = (labels: ReadonlyArray<string>): string =>
  `${labels.length === 1 ? "label" : "labels"} ${labels.join(", ")}`;

export const summarizeIssueDetailChanges = (
  before: IssueDetails,
  after: IssueDetails,
  keyOfIssue: (issueId: string) => string | undefined,
): string[] => {
  const sentences: string[] = [];
  if (before.title !== after.title)
    sentences.push(`Renamed from "${before.title}" to "${after.title}".`);
  if (before.description !== after.description) sentences.push("Edited the description.");
  if (before.dueDate !== after.dueDate)
    sentences.push(
      after.dueDate === undefined
        ? "Cleared the due date."
        : `Set the due date to ${after.dueDate}.`,
    );
  if (before.relatedIssueId !== after.relatedIssueId)
    sentences.push(
      after.relatedIssueId === undefined
        ? "Cleared the related issue."
        : `Linked ${keyOfIssue(after.relatedIssueId) ?? "a related issue"}.`,
    );
  const beforeLabels = new Set(before.labels);
  const afterLabels = new Set(after.labels);
  const added = [...afterLabels].filter((label) => !beforeLabels.has(label));
  const removed = [...beforeLabels].filter((label) => !afterLabels.has(label));
  if (added.length > 0) sentences.push(`Added ${labelList(added)}.`);
  if (removed.length > 0) sentences.push(`Removed ${labelList(removed)}.`);
  if (before.externalUrl !== after.externalUrl)
    sentences.push(
      after.externalUrl === undefined
        ? "Cleared the external URL."
        : `Set the external URL to ${after.externalUrl}.`,
    );
  if (before.prNumber !== after.prNumber)
    sentences.push(
      after.prNumber === undefined ? "Cleared the PR link." : `Linked PR #${after.prNumber}.`,
    );
  return sentences;
};
