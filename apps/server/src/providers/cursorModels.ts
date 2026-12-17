import type { ProviderModel } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { getBuiltInProviderSpec } from "./catalog.ts";
import { asString, isObject } from "./guards.ts";
import { stripAnsi } from "./loginOutput.ts";
import { grokModelsRequest } from "./providerAuthCatalog.ts";

const rows = Schema.Array(Schema.Unknown);
const decodeModels = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Union([rows, Schema.Struct({ models: rows }), Schema.Struct({ data: rows })]),
  ),
);

const modelRows = (raw: string) => {
  const output = stripAnsi(raw);
  const decoded = decodeModels(output);
  if (decoded._tag === "Some") {
    const value = decoded.value;
    if ("models" in value) return value.models;
    if ("data" in value) return value.data;

    return value;
  }

  return output.split(/\r?\n/).flatMap((line) => {
    const match = /^\s*[*\u2022-]?\s*([\w.]+(?:[-/:][\w.]+)+)(?:\s+.*)?$/.exec(line);
    return match ? [match[1]] : [];
  });
};

export const cursorModels = (cli: string, api: string) => {
  const defaults = getBuiltInProviderSpec("cursor").fallbackModels;
  const models = new Map<string, ProviderModel>(defaults.map((model) => [model.slug, model]));

  for (const entry of [...modelRows(cli), ...modelRows(api)]) {
    const row = isObject(entry) ? entry : {};
    const slug = (
      asString(entry) ??
      asString(row.id) ??
      asString(row.slug) ??
      asString(row.name)
    )?.trim();
    if (!slug || !/^[\w][\w.:/-]{0,159}$/.test(slug) || models.has(slug)) continue;

    const name =
      asString(row.display_name) ?? asString(row.displayName) ?? asString(row.name) ?? slug;
    models.set(slug, { slug, name, efforts: [] });
  }

  return [...models.values()];
};

export const fetchGrokModels = async (key: string, request: typeof fetch) => {
  const { url, headers } = grokModelsRequest(key);

  try {
    const response = await request(url, { headers, signal: AbortSignal.timeout(5000) });
    if (response.status === 401 || response.status === 403) return { rejected: true, body: "" };

    return { rejected: false, body: response.ok ? await response.text() : "" };
  } catch {
    return { rejected: false, body: "" };
  }
};
