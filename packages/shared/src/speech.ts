export interface SpeechCustomWordLike {
  readonly term: string;
  readonly aliases: ReadonlyArray<string>;
}

export interface SpeechBenchmarkLike {
  readonly accuracy: Readonly<Record<string, { readonly errorPercent: number }>>;
  readonly secondsPer30s: {
    readonly cpu?: number | null;
    readonly accelerated: number | null;
  };
}

export interface SpeechRecommendationModel {
  readonly id: string;
  readonly languages: ReadonlyArray<string>;
  readonly benchmark?: SpeechBenchmarkLike | undefined;
}

export type SpeechRecommendationRole = "recommended" | "faster" | "accurate";

const RECOMMENDATION_POLICY = {
  maxLanguageErrorPercent: 18,
  overallMaxWaitSeconds: 4.5,
  fastMaxWaitSeconds: 1.8,
  accurateMaxWaitSeconds: 8,
  waitWeight: 0.75,
  freeWaitSeconds: 1.5,
} as const;

export function recommendSpeechModels(
  models: ReadonlyArray<SpeechRecommendationModel>,
  languages: ReadonlyArray<string>,
  tier: "cpu" | "accelerated" | undefined,
): Map<string, SpeechRecommendationRole> {
  const wanted = [...new Set(languages)];
  const roles = new Map<string, SpeechRecommendationRole>();
  if (wanted.length === 0 || tier === undefined) return roles;
  const scored = models.flatMap((model) => {
    if (!wanted.every((language) => model.languages.includes(language))) return [];
    const errors = wanted.map((language) => model.benchmark?.accuracy[language]?.errorPercent);
    const wait = model.benchmark?.secondsPer30s[tier];
    if (
      wait == null ||
      !Number.isFinite(wait) ||
      wait < 0 ||
      errors.some((error) => error === undefined || !Number.isFinite(error) || error < 0)
    ) {
      return [];
    }
    const measured = errors as number[];
    const error = Math.exp(
      measured.reduce((sum, value) => sum + Math.log(Math.max(value, 0.01)), 0) / measured.length,
    );
    return [
      {
        id: model.id,
        error,
        worst: Math.max(...measured),
        wait,
        cost:
          error +
          RECOMMENDATION_POLICY.waitWeight *
            Math.max(0, wait - RECOMMENDATION_POLICY.freeWaitSeconds),
      },
    ];
  });
  if (scored.length === 0) return roles;
  const useful = scored.filter((m) => m.worst < RECOMMENDATION_POLICY.maxLanguageErrorPercent);
  const pool = useful.length > 0 ? useful : scored;
  const lowest = (
    items: ReadonlyArray<(typeof scored)[number]>,
    score: (item: (typeof scored)[number]) => number,
  ) =>
    items.reduce<(typeof scored)[number] | undefined>(
      (best, item) => (best === undefined || score(item) < score(best) ? item : best),
      undefined,
    );
  const withinBudget = pool.filter((m) => m.wait <= RECOMMENDATION_POLICY.overallMaxWaitSeconds);
  const best = (
    useful.length > 0
      ? lowest(withinBudget.length > 0 ? withinBudget : pool, (m) => m.cost)
      : lowest(pool, (m) => m.worst + m.error / 1000)
  )!;
  const quicker = pool.filter((m) => m.wait < best.wait);
  const fast =
    useful.length > 0
      ? (lowest(
          quicker.filter((m) => m.wait <= RECOMMENDATION_POLICY.fastMaxWaitSeconds),
          (m) => m.error,
        ) ?? lowest(quicker, (m) => m.wait + m.error / 1000))
      : undefined;
  const accurate =
    useful.length > 0
      ? lowest(
          pool.filter(
            (m) => m.error < best.error && m.wait <= RECOMMENDATION_POLICY.accurateMaxWaitSeconds,
          ),
          (m) => m.error,
        )
      : undefined;
  for (const [model, role] of [
    [best, "recommended"],
    [fast, "faster"],
    [accurate, "accurate"],
  ] as const) {
    if (model && !roles.has(model.id)) roles.set(model.id, role);
  }
  return roles;
}

export function effectiveSpeechLanguage(
  model: {
    readonly languages: ReadonlyArray<string>;
    readonly supportsLanguageDetection: boolean;
  },
  intent: string,
): string {
  if (model.languages.length === 1) return model.languages[0]!;
  if (intent !== "auto" && model.languages.includes(intent)) return intent;
  if (model.supportsLanguageDetection) return "auto";
  return model.languages.find((language) => language === "en") ?? model.languages[0] ?? "auto";
}

export function chooseSetupSpeechModel<
  Model extends SpeechRecommendationModel & {
    readonly supportsLanguageDetection: boolean;
  },
>(
  models: ReadonlyArray<Model>,
  input: {
    readonly selectedModelId: string;
    readonly intent: string;
    readonly preferred: ReadonlyArray<string>;
    readonly benchmarkTier: "cpu" | "accelerated" | undefined;
  },
):
  | { readonly model: Model; readonly language: string | null; readonly recommended: boolean }
  | undefined {
  if (input.intent === "auto" && input.preferred.length === 0) {
    const model = models.find(({ id }) => id === input.selectedModelId);
    return model ? { model, language: null, recommended: false } : undefined;
  }
  for (const language of input.intent === "auto" ? input.preferred : [input.intent]) {
    const capable = models.filter((model) => {
      const effective = effectiveSpeechLanguage(model, input.intent);
      return effective === language || (effective === "auto" && model.languages.includes(language));
    });
    const recommendedId = recommendSpeechModels(capable, [language], input.benchmarkTier)
      .keys()
      .next().value;
    const model =
      capable.find(({ id }) => id === input.selectedModelId) ??
      capable.find(({ id }) => id === recommendedId) ??
      capable[0];
    if (model) return { model, language, recommended: model.id === recommendedId };
  }
  return undefined;
}

const vocabularyKey = (value: string): string => value.trim().normalize("NFC").toLocaleLowerCase();

export function resolveSpeechVocabulary(input: {
  readonly personal: ReadonlyArray<SpeechCustomWordLike>;
  readonly project: ReadonlyArray<SpeechCustomWordLike>;
  readonly hints?: ReadonlyArray<string> | undefined;
}): {
  readonly speechCustomWords: ReadonlyArray<SpeechCustomWordLike>;
  readonly speechHints: ReadonlyArray<string>;
} {
  const seen = new Set<string>();
  const speechCustomWords = [...input.project, ...input.personal]
    .flatMap(({ term, aliases }) => {
      const cleanTerm = term.replace(/\s+/g, " ").trim();
      const key = vocabularyKey(cleanTerm);
      if (!cleanTerm || cleanTerm.length > 50 || seen.has(key)) return [];
      seen.add(key);
      const uniqueAliases = aliases
        .map((alias) => alias.replace(/\s+/g, " ").trim())
        .filter((alias) => {
          const aliasKey = vocabularyKey(alias);
          if (!alias || alias.length > 50 || seen.has(aliasKey)) return false;
          seen.add(aliasKey);
          return true;
        })
        .slice(0, 8);
      return [{ term: cleanTerm, aliases: uniqueAliases }];
    })
    .slice(0, 100);

  const known = new Set(
    speechCustomWords.flatMap(({ term, aliases }) => [term, ...aliases].map(vocabularyKey)),
  );
  const speechHints = (input.hints ?? [])
    .flatMap((hint) => {
      const term = hint.replace(/\s+/g, " ").trim();
      const key = vocabularyKey(term);
      if (term.length === 0 || term.length > 50 || known.has(key)) return [];
      known.add(key);
      return [term];
    })
    .slice(0, 32);

  return { speechCustomWords, speechHints };
}

const MAX_OPTIONS_BYTES = 128_000;

export function encodeSpeechPcmRequest(
  pcm: Uint8Array,
  options: Record<string, unknown>,
): Uint8Array<ArrayBuffer> {
  const metadata = new TextEncoder().encode(JSON.stringify(options));
  if (metadata.byteLength > MAX_OPTIONS_BYTES) {
    throw new Error("Speech options are too large.");
  }
  const body = new Uint8Array(4 + metadata.byteLength + pcm.byteLength);
  new DataView(body.buffer).setUint32(0, metadata.byteLength, true);
  body.set(metadata, 4);
  body.set(pcm, 4 + metadata.byteLength);
  return body;
}

export function decodeSpeechPcmRequest(body: Uint8Array): {
  readonly pcm: Uint8Array;
  readonly rawOptions: unknown;
} {
  if (body.byteLength < 4) {
    throw new Error("Missing speech options.");
  }
  const length = new DataView(body.buffer, body.byteOffset, body.byteLength).getUint32(0, true);
  if (length > MAX_OPTIONS_BYTES || 4 + length >= body.byteLength) {
    throw new Error("Invalid speech options length.");
  }
  const json = new TextDecoder("utf-8", { fatal: true }).decode(body.subarray(4, 4 + length));
  return {
    pcm: body.subarray(4 + length),
    rawOptions: JSON.parse(json) as unknown,
  };
}

export interface SkillCommandCandidate {
  readonly id: string;
  readonly command: string;
  readonly name: string;
}

export interface SpokenSkillMatch<S extends SkillCommandCandidate = SkillCommandCandidate> {
  readonly skill: S;
  readonly remainder: string;
}

const SPOKEN_SKILL_PREFIX_RE =
  /^(?:\/(?:(?:scuttle|skuttle):)?|\$|(?:forward\s+slash|slash|dollar\s+sign|dollar|skill)(?:\s+(?:scuttle|skuttle))?(?:\s+|:))/i;

const escapeRegex = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const buildSkillPhrasePattern = (skillId: string): RegExp => {
  const parts = skillId
    .split("-")
    .filter((part) => part.length > 0)
    .map(escapeRegex);
  return new RegExp(`^${parts.join("(?:[-\\s]+)")}(?=$|[\\s,.:;!?-])`, "i");
};

export function normalizeSpokenSkillCommand<S extends SkillCommandCandidate>(
  transcript: string,
  skills: ReadonlyArray<S>,
): SpokenSkillMatch<S> | null {
  const trimmed = transcript.trim();
  if (trimmed.length === 0 || skills.length === 0) return null;
  const prefixMatch = SPOKEN_SKILL_PREFIX_RE.exec(trimmed);
  if (!prefixMatch) return null;
  const afterPrefix = trimmed.slice(prefixMatch[0].length).trimStart();
  if (afterPrefix.length === 0) return null;

  const sorted = [...skills].toSorted((a, b) => b.id.length - a.id.length);
  for (const skill of sorted) {
    const match = buildSkillPhrasePattern(skill.id).exec(afterPrefix);
    if (!match) continue;
    const remainder = afterPrefix
      .slice(match[0].length)
      .replace(/^[,.:;\-\s]+/, "")
      .trim();
    return { skill, remainder };
  }
  return null;
}

export interface ParsedKeyChord {
  readonly mod: boolean;
  readonly ctrl: boolean;
  readonly alt: boolean;
  readonly shift: boolean;
  readonly key: string;
}

const MODIFIER_KEYS = new Set([
  "control",
  "ctrl",
  "meta",
  "cmd",
  "command",
  "shift",
  "alt",
  "option",
]);

const SPECIAL_KEY_ALIASES: Readonly<Record<string, string>> = {
  " ": "space",
  spacebar: "space",
  space: "space",
  escape: "escape",
  esc: "escape",
  enter: "enter",
  return: "enter",
  tab: "tab",
  backspace: "backspace",
  delete: "delete",
  arrowup: "up",
  up: "up",
  arrowdown: "down",
  down: "down",
  arrowleft: "left",
  left: "left",
  arrowright: "right",
  right: "right",
};

const normalizeChordKey = (raw: string): string => {
  const lower = raw.trim().toLowerCase();
  if (lower in SPECIAL_KEY_ALIASES) return SPECIAL_KEY_ALIASES[lower]!;
  return lower;
};

export function parseKeyChord(chord: string): ParsedKeyChord | null {
  const tokens = chord
    .split("+")
    .map((part) => part.trim().toLowerCase())
    .filter((part) => part.length > 0);
  if (tokens.length === 0) return null;
  let mod = false;
  let ctrl = false;
  let alt = false;
  let shift = false;
  let key: string | null = null;
  for (const token of tokens) {
    if (token === "mod" || token === "cmdorctrl" || token === "commandorcontrol") {
      mod = true;
    } else if (token === "ctrl" || token === "control") {
      ctrl = true;
    } else if (token === "alt" || token === "option") {
      alt = true;
    } else if (token === "shift") {
      shift = true;
    } else if (token === "meta" || token === "cmd" || token === "command") {
      mod = true;
    } else {
      key = normalizeChordKey(token);
    }
  }
  if (!key || MODIFIER_KEYS.has(key)) return null;
  return { mod, ctrl, alt, shift, key };
}

export interface ChordKeyboardEvent {
  readonly key: string;
  readonly code?: string | undefined;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
}

const keyFromEvent = (event: ChordKeyboardEvent): string => {
  if (event.code) {
    if (/^Key([A-Z])$/.test(event.code)) return event.code.slice(3).toLowerCase();
    if (/^Digit([0-9])$/.test(event.code)) return event.code.slice(5);
    if (event.code === "Space") return "space";
    if (/^F([1-9]|1[0-2])$/.test(event.code)) return event.code.toLowerCase();
  }
  return normalizeChordKey(event.key);
};

export function matchesKeyChord(event: ChordKeyboardEvent, chord: string, isMac: boolean): boolean {
  const parsed = parseKeyChord(chord);
  if (!parsed) return false;
  const expectMeta = parsed.mod && isMac;
  const expectCtrl = (parsed.mod && !isMac) || parsed.ctrl;
  if (event.metaKey !== expectMeta) return false;
  if (event.ctrlKey !== expectCtrl) return false;
  if (event.altKey !== parsed.alt) return false;
  if (event.shiftKey !== parsed.shift) return false;
  return keyFromEvent(event) === parsed.key;
}

export function chordFromKeyboardEvent(event: ChordKeyboardEvent, isMac: boolean): string | null {
  const key = keyFromEvent(event);
  if (!key || MODIFIER_KEYS.has(key) || key === "escape") return null;
  const isFunctionKey = /^f([1-9]|1[0-2])$/.test(key);
  const mod = isMac ? event.metaKey : event.ctrlKey;
  const ctrl = isMac ? event.ctrlKey : false;
  const hasModifier = mod || ctrl || event.altKey || event.shiftKey;
  if (!hasModifier && !isFunctionKey) return null;
  const parts: string[] = [];
  if (mod) parts.push("mod");
  if (ctrl) parts.push("ctrl");
  if (event.altKey) parts.push("alt");
  if (event.shiftKey) parts.push("shift");
  parts.push(key);
  return parts.join("+");
}

const DISPLAY_KEY_LABELS: Readonly<Record<string, string>> = {
  space: "Space",
  enter: "Enter",
  tab: "Tab",
  escape: "Esc",
  backspace: "Backspace",
  delete: "Delete",
  up: "↑",
  down: "↓",
  left: "←",
  right: "→",
};

export function formatKeyChordParts(chord: string, isMac: boolean): ReadonlyArray<string> {
  const parsed = parseKeyChord(chord);
  if (!parsed) return [chord];
  const parts: string[] = [];
  if (parsed.mod) parts.push(isMac ? "⌘" : "Ctrl");
  if (parsed.ctrl) parts.push(isMac ? "⌃" : "Ctrl");
  if (parsed.alt) parts.push(isMac ? "⌥" : "Alt");
  if (parsed.shift) parts.push(isMac ? "⇧" : "Shift");
  const keyLabel =
    DISPLAY_KEY_LABELS[parsed.key] ??
    (parsed.key.length === 1 || /^f\d+$/.test(parsed.key)
      ? parsed.key.toUpperCase()
      : parsed.key[0]!.toUpperCase() + parsed.key.slice(1));
  parts.push(keyLabel);
  return parts;
}

const ACCELERATOR_KEYS: Readonly<Record<string, string>> = {
  space: "Space",
  enter: "Return",
  tab: "Tab",
  escape: "Escape",
  backspace: "Backspace",
  delete: "Delete",
  up: "Up",
  down: "Down",
  left: "Left",
  right: "Right",
};

export function toDesktopAccelerator(chord: string): string | null {
  const parsed = parseKeyChord(chord);
  if (!parsed) return null;
  const parts: string[] = [];
  if (parsed.mod) parts.push("CommandOrControl");
  if (parsed.ctrl) parts.push("Control");
  if (parsed.alt) parts.push("Alt");
  if (parsed.shift) parts.push("Shift");
  const key =
    ACCELERATOR_KEYS[parsed.key] ??
    (parsed.key.length === 1 || /^f\d+$/.test(parsed.key)
      ? parsed.key.toUpperCase()
      : parsed.key[0]!.toUpperCase() + parsed.key.slice(1));
  parts.push(key);
  return parts.join("+");
}
