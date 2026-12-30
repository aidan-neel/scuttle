import { createStoredIdList } from "./storedIdList.ts";

/** Agents left out of this device's sidebar. They keep working and stay in search and mentions. */
const hidden = createStoredIdList("scuttle.hiddenAgents.v1", "scuttle:hidden-agents-changed");

export const toggleAgentHidden = hidden.toggle;

export const useHiddenAgentIds = (): ReadonlySet<string> => hidden.useIds().set;
