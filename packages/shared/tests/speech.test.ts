import { describe, expect, it } from "bun:test";
import {
  chordFromKeyboardEvent,
  decodeSpeechPcmRequest,
  effectiveSpeechLanguage,
  encodeSpeechPcmRequest,
  formatKeyChordParts,
  matchesKeyChord,
  normalizeSpokenSkillCommand,
  parseKeyChord,
  recommendSpeechModels,
  resolveSpeechVocabulary,
  toDesktopAccelerator,
} from "../src/speech.ts";

describe("speech PCM framing", () => {
  it("round-trips options and raw PCM bytes", () => {
    const pcm = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    const options = {
      speechLanguage: "en",
      speechTranslateToEnglish: false,
      speechCustomWords: [{ term: "T3 Code", aliases: ["TJ Joat"] }],
    };
    const encoded = encodeSpeechPcmRequest(pcm, options);
    const decoded = decodeSpeechPcmRequest(encoded);
    expect(decoded.rawOptions).toEqual(options);
    expect(Array.from(decoded.pcm)).toEqual(Array.from(pcm));
  });
});

describe("resolveSpeechVocabulary", () => {
  it("lets project spellings override personal ones and deduplicates hints", () => {
    const result = resolveSpeechVocabulary({
      personal: [
        { term: "t3 code", aliases: ["tee three"] },
        { term: "Scuttle", aliases: ["skuttle"] },
      ],
      project: [{ term: "T3 Code", aliases: ["TJ Joat"] }],
      hints: ["T3 Code", "Electrobun", "  go  ", "skuttle"],
    });
    expect(result.speechCustomWords).toEqual([
      { term: "T3 Code", aliases: ["TJ Joat"] },
      { term: "Scuttle", aliases: ["skuttle"] },
    ]);
    expect(result.speechHints).toEqual(["Electrobun", "go"]);
  });
});

describe("normalizeSpokenSkillCommand", () => {
  const skills = [
    { id: "go", command: "/scuttle:go", name: "go" },
    { id: "full-send", command: "/scuttle:full-send", name: "full-send" },
    { id: "babysit-pr", command: "/scuttle:babysit-pr", name: "babysit-pr" },
    { id: "architect", command: "/scuttle:architect", name: "architect" },
  ];

  it("matches explicit /go, $go, and /scuttle:go", () => {
    expect(normalizeSpokenSkillCommand("/go fix the build", skills)).toEqual({
      skill: skills[0]!,
      remainder: "fix the build",
    });
    expect(normalizeSpokenSkillCommand("$go check tests", skills)).toEqual({
      skill: skills[0]!,
      remainder: "check tests",
    });
    expect(normalizeSpokenSkillCommand("/scuttle:architect voice module", skills)).toEqual({
      skill: skills[3]!,
      remainder: "voice module",
    });
  });

  it("matches spoken slash and dollar skill invocations including multi-word hyphenated skills", () => {
    expect(normalizeSpokenSkillCommand("Slash go, add speech recognition", skills)).toEqual({
      skill: skills[0]!,
      remainder: "add speech recognition",
    });
    expect(normalizeSpokenSkillCommand("forward slash full send ship this PR", skills)).toEqual({
      skill: skills[1]!,
      remainder: "ship this PR",
    });
    expect(normalizeSpokenSkillCommand("dollar babysit PR: watch checks", skills)).toEqual({
      skill: skills[2]!,
      remainder: "watch checks",
    });
  });

  it("does not rewrite ordinary English sentences", () => {
    expect(normalizeSpokenSkillCommand("slash the budget by half", skills)).toBeNull();
    expect(normalizeSpokenSkillCommand("dollar bill on the desk", skills)).toBeNull();
    expect(normalizeSpokenSkillCommand("go fix the button", skills)).toBeNull();
  });
});

describe("keybind chords", () => {
  it("parses, matches, formats, and converts to desktop accelerators", () => {
    expect(parseKeyChord("mod+shift+d")).toEqual({
      mod: true,
      ctrl: false,
      alt: false,
      shift: true,
      key: "d",
    });
    expect(
      matchesKeyChord(
        { key: "D", code: "KeyD", ctrlKey: true, metaKey: false, altKey: false, shiftKey: true },
        "mod+shift+d",
        false,
      ),
    ).toBe(true);
    expect(
      matchesKeyChord(
        { key: "d", code: "KeyD", ctrlKey: false, metaKey: true, altKey: false, shiftKey: true },
        "mod+shift+d",
        true,
      ),
    ).toBe(true);
    expect(formatKeyChordParts("mod+shift+d", false)).toEqual(["Ctrl", "Shift", "D"]);
    expect(formatKeyChordParts("mod+shift+d", true)).toEqual(["⌘", "⇧", "D"]);
    expect(toDesktopAccelerator("mod+shift+d")).toBe("CommandOrControl+Shift+D");
    expect(toDesktopAccelerator("alt+space")).toBe("Alt+Space");
    expect(
      chordFromKeyboardEvent(
        { key: " ", code: "Space", ctrlKey: false, metaKey: false, altKey: true, shiftKey: false },
        false,
      ),
    ).toBe("alt+space");
  });
});

describe("model language and recommendation helpers", () => {
  it("resolves effective language and recommends balanced/faster models", () => {
    expect(
      effectiveSpeechLanguage({ languages: ["en"], supportsLanguageDetection: false }, "auto"),
    ).toBe("en");
    const roles = recommendSpeechModels(
      [
        {
          id: "fast",
          languages: ["en"],
          benchmark: {
            accuracy: { en: { errorPercent: 6 } },
            secondsPer30s: { cpu: 1.0, accelerated: 0.4 },
          },
        },
        {
          id: "balanced",
          languages: ["en"],
          benchmark: {
            accuracy: { en: { errorPercent: 3.9 } },
            secondsPer30s: { cpu: 2.1, accelerated: 1.1 },
          },
        },
      ],
      ["en"],
      "cpu",
    );
    expect(roles.get("balanced")).toBe("recommended");
    expect(roles.get("fast")).toBe("faster");
  });
});
