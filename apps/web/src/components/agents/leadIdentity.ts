import type { BotAvatar } from "@scuttle/shared/botAvatar";
import { createContext, type ReactNode } from "react";

export interface LeadIdentity {
  readonly name: string;
  readonly avatar: BotAvatar;
  readonly face: ReactNode;
}

/** A plain thread supplies null. Outside conversations (e.g. home), agent mentions keep their faces. */
export const LeadIdentityContext = createContext<LeadIdentity | null | undefined>(undefined);
