import { createContext, use } from "react";

/** Opens the create dialog from a page. The sidebar mounts its own, inside the narrow drawer. */
export const OpenCreateAgentContext = createContext<() => void>(() => undefined);

export const useOpenCreateAgent = () => use(OpenCreateAgentContext);
