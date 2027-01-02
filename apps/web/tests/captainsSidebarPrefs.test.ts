import { afterEach, expect, test } from "bun:test";
import { DEFAULT_PREFS, readPrefs } from "../src/components/captains/sidebar/sidebarPrefs.ts";

const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");

const store = (value: string | null) =>
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: () => value },
  });

afterEach(() => {
  if (original === undefined) Reflect.deleteProperty(globalThis, "localStorage");
  else Object.defineProperty(globalThis, "localStorage", original);
});

test("a stored folder grouping becomes the plain list and keeps the density", () => {
  store(JSON.stringify({ groupBy: "folders", density: "compact" }));
  expect(readPrefs()).toEqual({ groupBy: "none", density: "compact" });
});

test("a stored project grouping stays, and anything else falls back", () => {
  store(JSON.stringify({ groupBy: "projects", density: "detailed" }));
  expect(readPrefs()).toEqual({ groupBy: "projects", density: "detailed" });
  store("nope");
  expect(readPrefs()).toEqual(DEFAULT_PREFS);
});
