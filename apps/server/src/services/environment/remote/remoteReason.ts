import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { redactKnownSecrets, stripAnsi, truncate } from "../../../providers/loginOutput.ts";
import { redactSecrets } from "../../gitForge/redact.ts";
import { readRemoteBody } from "./transportRace.ts";

const MAX_BODY_BYTES = 64 * 1024;
const MAX_REASON_CHARS = 300;

const STACK_LINE = /^\s*at\s/;
const LABELLED_SECRET = /\b(token|secret|password|api[_-]?key)(\s*[=:]\s*)\S+/gi;
// A slash inside a branch, a repo ID, or a URL follows a word, a dot, a colon, or another slash.
const ABSOLUTE_PATH =
  /\b[A-Za-z]:[\\/](?:[^\\/\n"'`(),;:]+[\\/])*[^\s"'`(),;:]*|(?<![\w.:/~-])~?\/[^\s"'`(),;:]+/g;

const decodeError = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ error: Schema.String })),
);

/** Keeps what went wrong, without the other machine's stack traces, paths, or credentials. */
export const cleanRemoteReason = (message: string): string => {
  const lines = stripAnsi(message).split("\n");
  const stackStart = lines.findIndex((line) => STACK_LINE.test(line));
  const text = (stackStart === -1 ? lines : lines.slice(0, stackStart)).join(" ");
  const safe = redactKnownSecrets(redactSecrets(text))
    .replace(LABELLED_SECRET, "$1$2[redacted]")
    .replace(ABSOLUTE_PATH, "[path]");
  return truncate(safe.replace(/\s+/g, " ").trim(), MAX_REASON_CHARS);
};

/** Why the other machine turned a request down, or null when it gave no reason meant for a caller. */
export const readRemoteReason = async (response: Response): Promise<string | null> => {
  if (response.status < 400 || response.status >= 500) {
    void response.body?.cancel();
    return null;
  }
  const body = await readRemoteBody(response, MAX_BODY_BYTES);
  const decoded = decodeError(body?.toString() ?? "");
  return Option.isSome(decoded) ? cleanRemoteReason(decoded.value.error) || null : null;
};
