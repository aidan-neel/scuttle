import { createContext, use } from "react";

/** Opens the create dialog. */
export const OpenCreateAgentContext = createContext<() => void>(() => undefined);

export const useOpenCreateAgent = () => use(OpenCreateAgentContext);
