const deletesWithoutWhere = (text: string): boolean =>
  text
    .split(";")
    .some((statement) => /\bdelete\s+from\b/i.test(statement) && !/\bwhere\b/i.test(statement));

/** Text patterns that need a person, whatever tool they appear in. */
const RISK_RULES: ReadonlyArray<readonly [string, RegExp | ((text: string) => boolean)]> = [
  ["privilege escalation", /\b(?:sudo|doas)\b|(?:^|[\s;&|])su\s+/i],
  ["privilege escalation", /\bchmod\s+(?:-[a-zA-Z]+\s+)*0?777\b|\bchmod\b[^\n;&|]*\ba\+rwx\b/i],
  ["privilege escalation", /\bchown\b/i],
  [
    "a destructive filesystem wipe",
    /\brm\s+(?:-[^\s]+\s+)*(?:-[a-z]*r[a-z]*f[a-z]*|-[a-z]*f[a-z]*r[a-z]*)\s+(?:--no-preserve-root\s+)?["']?(?:\/+|~|\$HOME|\$\{HOME\})["']?(?:\s|$|\/|\*)/i,
  ],
  ["a destructive filesystem wipe", /\bmkfs(?:\.[a-z0-9]+)?\b/i],
  ["a destructive disk write", /\bdd\s+[^\n;&|]*\bif=|\bdd\b[^\n;&|]*\bof=\/dev\//i],
  ["a system file change", /(?:^|[\s'"=:])\/etc(?:\/|\b)/i],
  [
    "credential access",
    /(?:^|[\s'"=:(@/])(?:(?:~|\$HOME|\$\{HOME\})\/)?\.(?:ssh|aws|gnupg)(?:\/|\b)/i,
  ],
  [
    "secret file access",
    /(?:^|[\s'"=:@/])\.env(?!\.(?:example|sample|template)\b)(?:\.[a-z0-9_-]+)?(?=$|[\s'";|&:)])/i,
  ],
  [
    "a destructive git push",
    /\bgit\s+push\b[^\n;&|]*(?:--force(?:-with-lease)?\b|--force-if-includes\b|(?:^|\s)-[a-zA-Z]*f[a-zA-Z]*(?=\s|$))/i,
  ],
  ["a destructive git reset", /\bgit\s+reset\s+--hard\b/i],
  ["a destructive git clean", /\bgit\s+clean\b[^\n;&|]*-[a-zA-Z]*f/i],
  ["an external release", /\bgh\s+release\s+(?!list\b|view\b|download\b)/i],
  ["a package publish", /\b(?:npm|pnpm|yarn|bun)\s+publish\b|\bcargo\s+publish\b/i],
  ["a cluster change", /\bkubectl\s+(?:delete|apply|drain|cordon)\b/i],
  ["an infrastructure change", /\bterraform\s+(?:apply|destroy|import|taint)\b/i],
  ["destructive SQL", /\b(?:drop\s+(?:table|database|schema)|truncate\s+table)\b/i],
  ["destructive SQL", deletesWithoutWhere],
  ["remote script execution", /\b(?:curl|wget)\b[^\n|]*\|\s*(?:sudo\s+)?(?:ba|z|da|k)?sh\b/i],
  [
    "an external publish or deploy",
    /\b(?:docker|podman)\s+push\b|\b(?:fly|vercel|netlify)\s+deploy\b/i,
  ],
  ["system power control", /\b(?:shutdown|reboot|poweroff|halt)\b|\bkill\s+-9\s+1\b/i],
];

export const findRisk = (text: string): string | null =>
  RISK_RULES.find(([, rule]) => (typeof rule === "function" ? rule(text) : rule.test(text)))?.[0] ??
  null;
