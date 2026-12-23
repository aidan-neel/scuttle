import { createContext } from "react";
import type { PrRef } from "./entityLinks.ts";

export const PrRailContext = createContext<{
  readonly pr: PrRef | null;
  readonly select: (pr: PrRef | null, opener?: HTMLElement) => void;
} | null>(null);
