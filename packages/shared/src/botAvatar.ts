import { md5 } from "@noble/hashes/legacy.js";
import { utf8ToBytes } from "@noble/hashes/utils.js";

export const BOT_SHAPES = [
  "orb",
  "cloud",
  "pebble",
  "sparkle",
  "clover",
  "heart",
  "puff",
  "drop",
  "bean",
  "delta",
  "house",
  "burst",
  "hex",
] as const;

export type BotShape = (typeof BOT_SHAPES)[number];

export const BOT_COLORS = [
  "white",
  "brown",
  "red",
  "orange",
  "amber",
  "yellow",
  "green",
  "teal",
  "blue",
  "violet",
  "pink",
  "gray",
] as const;

export type BotColor = (typeof BOT_COLORS)[number];

export interface BotAvatar {
  readonly shape: BotShape;
  readonly color: BotColor;
}

export const isBotShape = (value: unknown): value is BotShape =>
  typeof value === "string" && (BOT_SHAPES as ReadonlyArray<string>).includes(value);

export const isBotColor = (value: unknown): value is BotColor =>
  typeof value === "string" && (BOT_COLORS as ReadonlyArray<string>).includes(value);

const pick = <T>(items: readonly [T, ...T[]], byte: number): T =>
  items[byte % items.length] ?? items[0];

export const deriveBotAvatar = (seed: string): BotAvatar => {
  const digest = md5(utf8ToBytes(seed));

  return {
    shape: pick(BOT_SHAPES, digest[0] ?? 0),
    color: pick(BOT_COLORS, digest[1] ?? 0),
  };
};

export const encodeBotAvatar = (avatar: BotAvatar): string => `${avatar.shape}:${avatar.color}`;

export const decodeBotAvatar = (raw: string | null | undefined): BotAvatar | undefined => {
  const [shape, color, ...rest] = (raw ?? "").split(":");
  if (rest.length > 0 || !isBotShape(shape) || !isBotColor(color)) return undefined;

  return { shape, color };
};

export const resolveBotAvatar = (stored: string | null | undefined, seed: string): BotAvatar =>
  decodeBotAvatar(stored) ?? deriveBotAvatar(seed);

export const botAvatarFor = (bot: {
  readonly id: string;
  readonly avatar?: BotAvatar | undefined;
}): BotAvatar => bot.avatar ?? deriveBotAvatar(bot.id);
