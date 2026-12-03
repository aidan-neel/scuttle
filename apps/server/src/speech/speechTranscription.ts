import type { SpeechCustomWords, SpeechTranscriptionOptions } from "@scuttle/contracts";
import {
  makeSpeechTextCorrector,
  normalizeSpeechCustomWords,
  speechRecognitionWords,
} from "./customWords.ts";
import { removeSpeechFillerWords } from "./fillerWords.ts";
import type { LoadedNativeSpeechModel, NativeSpeechOptions } from "./native.ts";

/**
 * transcribe.cpp accepts a language only when it equals an entry of the GGUF's
 * `general.languages` byte for byte. "auto" omits the hint.
 */
export function nativeSpeechLanguage(
  advertised: ReadonlyArray<string>,
  language: string,
): string | undefined {
  if (language === "auto") return undefined;
  const tag = (value: string) => value.toLowerCase().replaceAll("_", "-");
  const wanted = tag(language);
  return (
    advertised.find((entry) => entry === language) ??
    advertised.find((entry) => tag(entry) === wanted) ??
    (wanted.includes("-")
      ? undefined
      : advertised.find((entry) => tag(entry).split("-", 1)[0] === wanted)) ??
    language
  );
}

export interface SpeechVocabulary {
  readonly dictionary: SpeechCustomWords;
  readonly customWords: ReadonlyArray<string>;
  readonly recognitionWords: ReadonlyArray<string>;
}

export const speechVocabulary = (options: SpeechTranscriptionOptions): SpeechVocabulary => {
  const dictionary = normalizeSpeechCustomWords(options.speechCustomWords);
  const customWords = dictionary.map(({ term }) => term);
  const recognitionWords = speechRecognitionWords(options.speechHints, customWords);
  return { dictionary, customWords, recognitionWords };
};

/** The words to bias the model toward, or undefined when the model cannot take them. */
export const modelVocabulary = (
  model: LoadedNativeSpeechModel,
  vocabulary: SpeechVocabulary,
  translateToEnglish: boolean,
): ReadonlyArray<string> | undefined =>
  model.supportsVocabulary && !translateToEnglish && vocabulary.recognitionWords.length > 0
    ? vocabulary.recognitionWords
    : undefined;

/** Fuzzy correction only runs for custom words the model was not already biased toward. */
export const speechTextCorrector = (
  vocabulary: SpeechVocabulary,
  biasedWords: ReadonlyArray<string> | undefined,
) => makeSpeechTextCorrector(biasedWords ? [] : vocabulary.customWords, vocabulary.dictionary);

export const nativeSpeechOptions = (
  model: LoadedNativeSpeechModel,
  language: string,
  translateToEnglish: boolean,
  vocabulary: ReadonlyArray<string> | undefined,
): NativeSpeechOptions => {
  const hint = nativeSpeechLanguage(model.languages, language);
  return {
    timestamps: "none",
    ...(hint ? { language: hint } : {}),
    ...(translateToEnglish ? { task: "translate", targetLanguage: "en" } : {}),
    ...(vocabulary ? { vocabulary } : {}),
  };
};

export const transcriptLanguage = (
  language: string,
  translateToEnglish: boolean,
): string | undefined => (translateToEnglish ? "en" : language === "auto" ? undefined : language);

export const finalizeSpeechTranscript = (
  text: string,
  removeFillers: boolean,
  language: string | undefined,
): string => (removeFillers ? removeSpeechFillerWords(text, language) : text).trim();
