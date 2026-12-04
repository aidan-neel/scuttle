import { describe, expect, test } from "bun:test";
import {
  BOT_COLORS,
  BOT_SHAPES,
  decodeBotAvatar,
  deriveBotAvatar,
  encodeBotAvatar,
  resolveBotAvatar,
} from "../src/botAvatar.ts";

describe("deriveBotAvatar", () => {
  test("returns the same shape and color for the same seed", () => {
    expect(deriveBotAvatar("agent-1")).toEqual(deriveBotAvatar("agent-1"));
    expect(deriveBotAvatar("agent-1")).toEqual({ shape: "hex", color: "violet" });
  });

  test("spreads many seeds across every shape and color", () => {
    const avatars = Array.from({ length: 2_000 }, (_, index) => deriveBotAvatar(`bot-${index}`));

    expect(new Set(avatars.map((avatar) => avatar.shape))).toEqual(new Set(BOT_SHAPES));
    expect(new Set(avatars.map((avatar) => avatar.color))).toEqual(new Set(BOT_COLORS));
  });
});

describe("bot avatar codec", () => {
  test("round-trips every shape and color pair", () => {
    for (const shape of BOT_SHAPES) {
      for (const color of BOT_COLORS) {
        expect(decodeBotAvatar(encodeBotAvatar({ shape, color }))).toEqual({ shape, color });
      }
    }
  });

  test("rejects legacy style names, empty values, and malformed pairs", () => {
    for (const raw of [
      "bottts-neutral",
      "identicon",
      "",
      null,
      undefined,
      "orb",
      "orb:",
      "orb:blue:x",
    ]) {
      expect(decodeBotAvatar(raw)).toBeUndefined();
    }
    expect(decodeBotAvatar("blob:blue")).toBeUndefined();
    expect(decodeBotAvatar("orb:mauve")).toBeUndefined();
  });

  test("maps legacy and missing stored values onto the seed's derived avatar", () => {
    const derived = deriveBotAvatar("agent-legacy");

    expect(resolveBotAvatar("bottts-neutral", "agent-legacy")).toEqual(derived);
    expect(resolveBotAvatar(null, "agent-legacy")).toEqual(derived);
    expect(resolveBotAvatar("heart:pink", "agent-legacy")).toEqual({
      shape: "heart",
      color: "pink",
    });
  });
});
