export const COMPOSER_ID = "composer-prompt";
export const agentComposerId = (agentId: string) => `composer-agent-${agentId}`;

/** The composer a page opens with, so focus can land there after a navigation. */
export const composerIdForHref = (href: string): string => {
  const { pathname } = new URL(href, "http://app.invalid");
  if (!pathname.startsWith("/bots/")) return COMPOSER_ID;
  const agentId = pathname.slice("/bots/".length).split("/")[0] ?? "";
  return agentComposerId(agentId);
};

export const focusComposerWhenNavigated = (navigation: Promise<unknown>): Promise<void> =>
  navigation.then(() => document.getElementById(COMPOSER_ID)?.focus());
