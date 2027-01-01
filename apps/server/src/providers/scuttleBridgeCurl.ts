import { readShellScript } from "../services/governance/shellCommands.ts";
import type { ShellWord } from "../services/governance/shellWords.ts";

const PLAIN_FLAG = /^(?:-[sSfi]+|--(?:silent|show-error|fail|include))$/;
const PLAIN_OPTION = /^(?:-[sSfi]*X|--request|-m|--max-time)$/;
/** Their value names a file to upload when it starts with `@`. */
const DATA_OPTION = /^(?:-H|--header|-d|--data|--data-raw|--json)$/;

const readTargets = (args: ReadonlyArray<ShellWord>): ReadonlyArray<string> | null => {
  const targets: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    const { value } = args[index]!;
    if (PLAIN_FLAG.test(value) || /^-X[A-Z]+$/.test(value)) continue;
    if (PLAIN_OPTION.test(value)) {
      index += 1;
      continue;
    }
    if (DATA_OPTION.test(value)) {
      index += 1;
      if (args[index]?.value.startsWith("@") !== false) return null;
      continue;
    }
    if (value.startsWith("-")) return null;
    targets.push(value);
  }
  return targets;
};

/** One plain curl call to Scuttle's own API, with nothing else on the line. */
export const isScuttleBridgeCurl = (
  toolName: string,
  command: string | undefined,
  apiBaseUrl: string | undefined,
): boolean => {
  if (toolName !== "Bash" || !command || !apiBaseUrl) return false;
  const script = readShellScript(command, { cwd: "/", home: "/" });
  if (script.kind !== "parsed" || script.invocations.length !== 1) return false;

  const [curl] = script.invocations;
  if (curl?.program !== "curl" || curl.assigns.length > 0 || curl.redirects.length > 0)
    return false;
  if (curl.hasInlineInput || curl.substitutions.length > 0) return false;

  const targets = readTargets(curl.args);
  const bases = [apiBaseUrl.replace(/\/+$/, ""), "$SCUTTLE_API_URL", "${SCUTTLE_API_URL}"];
  return targets?.length === 1 && bases.some((base) => targets[0]!.startsWith(`${base}/api/`));
};
