import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { CliDeps } from "./deps.ts";

export type ApiResult<T> =
  | { kind: "ok"; value: T }
  | { kind: "status"; status: number; message: string }
  | { kind: "network"; message: string };

export interface RequestOptions {
  method?: "GET" | "POST" | "DELETE";
  body?: unknown;
  token?: string;
}

const REQUEST_TIMEOUT_MS = 20_000;

const decodeErrorBody = Schema.decodeUnknownOption(Schema.Struct({ error: Schema.String }));

export const trimServer = (server: string): string => server.replace(/\/+$/, "");

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** The server URL without a trailing slash, or null unless it is https or http on this machine. */
export function normalizeServer(input: string): string | null {
  let parsed: URL;

  try {
    parsed = new URL(input.trim());
  } catch {
    return null;
  }

  const loopback = LOOPBACK_HOSTS.has(parsed.hostname);
  const allowed = parsed.protocol === "https:" || (loopback && parsed.protocol === "http:");

  if (!allowed || parsed.username !== "" || parsed.password !== "") return null;

  return `${parsed.origin}${trimServer(parsed.pathname)}`;
}

export async function callApi<T>(
  deps: CliDeps,
  server: string,
  path: string,
  schema: Schema.Decoder<T>,
  options: RequestOptions = {},
): Promise<ApiResult<T>> {
  const sent = await send(deps, server, path, options);

  if (sent.kind !== "ok") return sent;

  const decoded = Schema.decodeUnknownOption(schema)(sent.value);

  if (Option.isSome(decoded)) return { kind: "ok", value: decoded.value };

  return {
    kind: "status",
    status: 200,
    message: "the server sent a response this scuttle does not understand; update scuttle",
  };
}

export async function callApiEmpty(
  deps: CliDeps,
  server: string,
  path: string,
  options: RequestOptions = {},
): Promise<ApiResult<null>> {
  const sent = await send(deps, server, path, options);

  return sent.kind === "ok" ? { kind: "ok", value: null } : sent;
}

async function send(
  deps: CliDeps,
  server: string,
  path: string,
  options: RequestOptions,
): Promise<ApiResult<unknown>> {
  const headers: Record<string, string> = { accept: "application/json" };

  if (options.body !== undefined) headers["content-type"] = "application/json";
  if (options.token) headers.authorization = `Bearer ${options.token}`;

  let response: Response;

  try {
    response = await deps.fetch(`${trimServer(server)}${path}`, {
      method: options.method ?? "GET",
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: AbortSignal.any([deps.signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
    });
  } catch (error) {
    return { kind: "network", message: error instanceof Error ? error.message : String(error) };
  }

  const body = await readBody(response);

  if (response.ok) return { kind: "ok", value: body };

  const decoded = decodeErrorBody(body);

  return {
    kind: "status",
    status: response.status,
    message: Option.isSome(decoded) ? decoded.value.error : `HTTP ${response.status}`,
  };
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text().catch(() => "");

  try {
    return text ? JSON.parse(text) : undefined;
  } catch {
    return undefined;
  }
}
