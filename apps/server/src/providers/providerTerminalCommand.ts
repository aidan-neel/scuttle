const INSTANCE_HOME_VARS = [
  "GEMINI_HOME",
  "FX_HOME",
  "GROK_HOME",
  "AGY_CLI_FORCE_FILE_TOKEN_STORAGE",
  "AGY_ACP_FORCE_FILE_STORAGE",
  "APPDATA",
  "VIBE_HOME",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "XDG_STATE_HOME",
] as const;

const SECRET_NAME = /KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL/i;

const quote = (value: string, platform: NodeJS.Platform): string =>
  platform === "win32" ? `'${value.replaceAll("'", "''")}'` : `'${value.replaceAll("'", "'\\''")}'`;

export const terminalLoginCommand = (input: {
  readonly command: string;
  readonly env: Readonly<Record<string, string>>;
  readonly baseEnv: Readonly<Record<string, string | undefined>>;
  readonly platform: NodeJS.Platform;
}): string => {
  const assignments = INSTANCE_HOME_VARS.filter(
    (name) => !SECRET_NAME.test(name) && input.env[name] !== undefined,
  )
    .filter((name) => input.env[name] !== input.baseEnv[name])
    .map((name) => ({ name, value: quote(input.env[name] ?? "", input.platform) }));
  if (assignments.length === 0) return input.command;

  if (input.platform === "win32")
    return `${assignments.map((entry) => `$env:${entry.name}=${entry.value}`).join("; ")}; ${input.command}`;
  return `${assignments.map((entry) => `${entry.name}=${entry.value}`).join(" ")} ${input.command}`;
};
