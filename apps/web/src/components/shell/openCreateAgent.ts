import { createContext, use } from "react";

/** The shell owns the create dialog, so any page can open it while there are no agents. */
export const OpenCreateAgentContext = createContext<() => void>(() => undefined);

export const useOpenCreateAgent = () => use(OpenCreateAgentContext);
