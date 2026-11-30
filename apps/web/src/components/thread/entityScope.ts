import { createContext } from "react";

/** The project of the conversation on screen; bare keys outside it stay text. */
export const EntityProjectContext = createContext<string | null>(null);
