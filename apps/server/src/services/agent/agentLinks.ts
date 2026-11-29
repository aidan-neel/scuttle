const escapeLinkText = (text: string): string => text.replace(/[[\]]/g, "\\$&");

export const formatThreadLink = (title: string, threadId: string): string =>
  `[${escapeLinkText(title.trim() || "Thread")}](scuttle-thread://${threadId})`;

export const formatIssueLink = (key: string, issueId: string): string =>
  `[${escapeLinkText(key)}](scuttle-issue://${issueId})`;

export const formatPrLink = (prUrl: string): string => {
  const number = /\/pull\/(\d+)/.exec(prUrl)?.[1];
  return `[${number ? `#${number}` : "PR"}](${prUrl})`;
};
