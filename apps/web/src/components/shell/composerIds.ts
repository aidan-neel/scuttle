export const COMPOSER_ID = "composer-prompt";
export const agentComposerId = (agentId: string) => `composer-agent-${agentId}`;
export const threadComposerId = (threadId: string) => `composer-${threadId}`;

const routeParam = (pathname: string, prefix: string) =>
  pathname.startsWith(prefix) ? (pathname.slice(prefix.length).split("/")[0] ?? "") : null;

export const composerIdForHref = (href: string): string => {
  const { pathname } = new URL(href, "http://app.invalid");
  const agentId = routeParam(pathname, "/bots/");
  if (agentId !== null) return agentComposerId(agentId);
  const threadId = routeParam(pathname, "/threads/");
  if (threadId !== null) return threadComposerId(threadId);
  return COMPOSER_ID;
};

export const focusComposerWhenNavigated = (navigation: Promise<unknown>): Promise<void> =>
  navigation.then(() => document.getElementById(COMPOSER_ID)?.focus());
