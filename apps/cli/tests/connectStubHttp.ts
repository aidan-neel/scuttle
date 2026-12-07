import { randomBytes } from "node:crypto";
import { strictParseOptions } from "@scuttle/contracts";
import * as Schema from "effect/Schema";

export const randomHex = (bytes: number) => randomBytes(bytes).toString("hex");

export const bearerToken = (request: Request): string | null => {
  const header = request.headers.get("authorization");
  if (!header?.startsWith("Bearer ")) return null;
  const token = header.slice(7).trim();

  return token.length > 0 ? token : null;
};

export const decodeBody = async <A>(
  request: Request,
  schema: Schema.Decoder<A>,
): Promise<A | null> => {
  try {
    const raw: unknown = await request.json();

    return Schema.decodeUnknownSync(schema)(raw, strictParseOptions);
  } catch {
    return null;
  }
};

export const jsonError = (message: string, status: number) =>
  Response.json({ error: message }, { status });
