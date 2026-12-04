const STEER_LEAD = "Message from your parent while you work:\n\n";

export const formatParentSteer = (message: string): string => `${STEER_LEAD}${message}`;

export const parseParentSteer = (prompt: string): string | undefined =>
  prompt.startsWith(STEER_LEAD) ? prompt.slice(STEER_LEAD.length) : undefined;
