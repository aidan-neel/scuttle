import { SpeechBenchmark } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import catalog from "./catalog.json" with { type: "json" };

const SpeechCatalogModel = Schema.Struct({
  id: Schema.String,
  revision: Schema.String,
  name: Schema.String,
  description: Schema.String,
  filename: Schema.String,
  size: Schema.Finite,
  sha256: Schema.String,
  languages: Schema.Array(Schema.String),
  benchmark: SpeechBenchmark,
  recommended: Schema.Boolean,
  supportsStreaming: Schema.Boolean,
  supportsLanguageDetection: Schema.Boolean,
  supportsTranslation: Schema.Boolean,
});

export type SpeechModel = typeof SpeechCatalogModel.Type;

let cachedModels: ReadonlyArray<SpeechModel> | null = null;
let cachedModelsById: ReadonlyMap<string, SpeechModel> | null = null;

export const getSpeechModels = (): ReadonlyArray<SpeechModel> => {
  if (cachedModels === null) {
    cachedModels = Schema.decodeUnknownSync(Schema.Array(SpeechCatalogModel))(catalog.models);
  }
  return cachedModels;
};

export const getSpeechModel = (modelId: string): SpeechModel | undefined => {
  if (cachedModelsById === null) {
    cachedModelsById = new Map(getSpeechModels().map((model) => [model.id, model]));
  }
  return cachedModelsById.get(modelId);
};

const SUPPORTED_PLATFORMS = new Set([
  "darwin-arm64",
  "darwin-x64",
  "win32-x64",
  "linux-x64",
  "linux-arm64",
]);

export function isSpeechPlatformSupported(
  platform: string,
  arch: string,
  libc?: "gnu" | "musl",
): boolean {
  if (platform === "linux" && libc === "musl") return false;
  return SUPPORTED_PLATFORMS.has(`${platform}-${arch}`);
}
