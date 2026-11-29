import { DEFAULT_SPEECH_MODEL_ID, SpeechBenchmark } from "@scuttle/contracts";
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

export const SPEECH_MODELS: ReadonlyArray<SpeechModel> = Schema.decodeUnknownSync(
  Schema.Array(SpeechCatalogModel),
)(catalog.models);

export { DEFAULT_SPEECH_MODEL_ID };

export const getSpeechModel = (modelId: string): SpeechModel | undefined =>
  SPEECH_MODELS.find((model) => model.id === modelId);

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
  if (platform === "linux" && libc !== undefined && libc !== "gnu") {
    return false;
  }
  return SUPPORTED_PLATFORMS.has(`${platform}-${arch}`);
}
