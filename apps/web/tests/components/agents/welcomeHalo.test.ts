import type { TurnOrigin } from "@scuttle/contracts";
import { describe, expect, test } from "bun:test";
import { showsWelcomeHalo } from "../../../src/components/agents/welcomeHalo.ts";

const turn = (origin?: TurnOrigin) => (origin === undefined ? {} : { origin });

describe("showsWelcomeHalo", () => {
  test("shows on a bot with no turns", () => {
    expect(showsWelcomeHalo([])).toBe(true);
  });

  test("shows while the system intro turn is the only turn, running or finished", () => {
    expect(showsWelcomeHalo([turn("system")])).toBe(true);
  });

  test("bows out once the user sends a message after the intro", () => {
    expect(showsWelcomeHalo([turn("system"), turn("user")])).toBe(false);
  });

  test("bows out after a later system turn so it never lingers over a transcript", () => {
    expect(showsWelcomeHalo([turn("system"), turn("system")])).toBe(false);
  });

  test("hides when the first turn is a user or legacy turn without an origin", () => {
    expect(showsWelcomeHalo([turn("user")])).toBe(false);
    expect(showsWelcomeHalo([turn()])).toBe(false);
    expect(showsWelcomeHalo([turn("agent")])).toBe(false);
  });
});
