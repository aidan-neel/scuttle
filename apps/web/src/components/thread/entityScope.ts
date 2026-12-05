import { createContext } from "react";
import type { NamedThread } from "./entityLinks.ts";

export const BareKeyProjectContext = createContext<string | null>(null);

const NO_NAMES: ReadonlyArray<NamedThread> = [];

export const CrewNamesContext = createContext<ReadonlyArray<NamedThread>>(NO_NAMES);
