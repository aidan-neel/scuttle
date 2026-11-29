const escapeLinkText = (text: string): string => text.replace(/[[\]]/g, "\\$&");

export const formatThreadLink = (title: string, threadId: string): string =>
  `[${escapeLinkText(title.trim() || "Thread")}](scuttle-thread://${threadId})`;

export const formatDelegationLink = (delegation: {
  readonly key: string;
  readonly childThreadId: string;
}): string => formatThreadLink(delegation.key, delegation.childThreadId);

export const formatPrLink = (prUrl: string): string => {
  const number = /\/pull\/(\d+)/.exec(prUrl)?.[1];
  return `[${number ? `#${number}` : "PR"}](${prUrl})`;
};
