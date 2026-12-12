import type { BotAvatar } from "@scuttle/shared/botAvatar";
import { createContext, type ReactNode } from "react";

export interface LeadIdentity {
  readonly name: string;
  readonly avatar: BotAvatar;
  readonly face: ReactNode;
}

/** The bot whose conversation this is, so the Lead's own cards can say who is asking. */
export const LeadIdentityContext = createContext<LeadIdentity | null>(null);
