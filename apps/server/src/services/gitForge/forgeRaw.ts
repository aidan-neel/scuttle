import * as Effect from "effect/Effect";
import { CLI_BINARY } from "./forgeCli.ts";
import { authHeaders, ForgeHttpError } from "./forgeHttp.ts";
import type { ForgeTransport } from "./pullRequests.ts";
import { commandFailure } from "./processRunner.ts";
import { redactSecrets } from "./redact.ts";

export interface RawForgeResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: unknown;
}

const MAX_BODY_BYTES = 20_000_000;
const STATUS_LINE = /^HTTP\/[\d.]+\s+(\d{3})/;

const parseJson = (text: string): unknown => {
  if (text.trim().length === 0) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

export const parseCliHttpOutput = (stdout: string): RawForgeResponse | null => {
  const text = stdout.replace(/^\s+/, "");
  const match = STATUS_LINE.exec(text);
  if (match === null) return null;
  const separator = /\r?\n\r?\n/.exec(text);
  const head = separator === null ? text : text.slice(0, separator.index);
  const bodyText = separator === null ? "" : text.slice(separator.index + separator[0].length);
  const headers: Record<string, string> = {};
  for (const line of head.split(/\r?\n/).slice(1)) {
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    headers[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim();
  }
  return { status: Number(match[1]), headers, body: parseJson(bodyText) };
};

export const forgeGetRaw = (
  transport: ForgeTransport,
  path: string,
  options?: { readonly etag?: string },
): Effect.Effect<RawForgeResponse, ForgeHttpError> => {
  if (transport.kind === "http") {
    const base =
      transport.host === "github.com"
        ? "https://api.github.com"
        : `https://${transport.host}/api/v3`;
    return Effect.gen(function* () {
      const response = yield* Effect.tryPromise({
        try: () =>
          transport.fetch(`${base}/${path}`, {
            method: "GET",
            headers: {
              ...authHeaders(transport.forge, transport.token),
              ...(options?.etag !== undefined ? { "If-None-Match": options.etag } : {}),
            },
            signal: AbortSignal.timeout(20_000),
          }),
        catch: (cause) =>
          new ForgeHttpError({
            status: 0,
            detail: `Could not reach ${transport.host}: ${redactSecrets(String(cause), [transport.token])}`,
          }),
      });
      const text = yield* Effect.tryPromise({
        try: () => response.text(),
        catch: () => new ForgeHttpError({ status: 0, detail: "Forge response was cut off." }),
      });
      if (text.length > MAX_BODY_BYTES) {
        return yield* new ForgeHttpError({
          status: 502,
          detail: "GitHub returned a response that is too large to import.",
        });
      }
      const headers: Record<string, string> = {};
      response.headers.forEach((value, key) => {
        headers[key.toLowerCase()] = value;
      });
      return { status: response.status, headers, body: parseJson(text) };
    });
  }
  const argv = [
    CLI_BINARY[transport.forge],
    "api",
    "-i",
    "--hostname",
    transport.host,
    "-X",
    "GET",
    ...(options?.etag !== undefined ? ["-H", `If-None-Match: ${options.etag}`] : []),
    path,
  ];
  return transport.runner(argv, { cwd: transport.cwd, timeoutMs: 30_000 }).pipe(
    Effect.flatMap((result) => {
      const parsed = parseCliHttpOutput(result.stdout);
      if (parsed !== null) return Effect.succeed(parsed);
      const detail = commandFailure(result, `${CLI_BINARY[transport.forge]} api failed`);
      const unauthenticated = /gh auth login|not logged in|authentication/i.test(detail);
      return Effect.fail(
        new ForgeHttpError({ status: unauthenticated ? 401 : 0, detail: redactSecrets(detail) }),
      );
    }),
  );
};
