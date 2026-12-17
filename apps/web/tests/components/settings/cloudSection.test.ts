import { describe, expect, test } from "bun:test";
import { LinkedEnvironment, normalizePairingCode } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import {
  environmentPlatform,
  formatPairingInput,
  lastSeenLabel,
} from "../../../src/components/settings/cloudFormat.ts";
import {
  resolveSectionId,
  sectionById,
  settingsGroupAnchor,
} from "../../../src/components/settings/sections.ts";
import {
  filterSettingsGroups,
  matchingGroupAnchor,
} from "../../../src/components/settings/sectionSearch.ts";

const visibleSectionIds = (query: string) =>
  filterSettingsGroups(query).flatMap((group) => group.sections.map((section) => section.id));

describe("pairing code input", () => {
  test.each([
    { typed: "abcd", shown: "ABCD" },
    { typed: "abcde", shown: "ABCD-E" },
    { typed: "ABCD-", shown: "ABCD" },
    { typed: "abcd efgh", shown: "ABCD-EFGH" },
    { typed: "abcd-efgh", shown: "ABCD-EFGH" },
    { typed: "abcdefghjk", shown: "ABCD-EFGH" },
    { typed: " a.b/c_d-e ", shown: "ABCD-E" },
  ])("shows $typed as $shown", ({ typed, shown }) => {
    expect(formatPairingInput(typed)).toBe(shown);
  });

  test("accepts a code typed with or without the dash", () => {
    expect(normalizePairingCode(formatPairingInput("hjkm7npq"))).toBe(
      normalizePairingCode("HJKM-7NPQ"),
    );
    expect(normalizePairingCode(formatPairingInput("hjkm-7npq"))).not.toBeNull();
  });

  test("rejects a short code and characters outside the pairing alphabet", () => {
    expect(normalizePairingCode(formatPairingInput("hjkm7np"))).toBeNull();
    expect(normalizePairingCode(formatPairingInput("hjkm7np0"))).toBeNull();
  });
});

describe("linked environment labels", () => {
  const now = Date.parse("2026-12-06T12:00:00Z");

  test("says how long ago the machine checked in", () => {
    expect(lastSeenLabel("2026-12-06T11:58:00Z", now)).toBe("Last seen 2m ago");
    expect(lastSeenLabel("2026-12-06T11:59:45Z", now)).toBe("Last seen just now");
    expect(lastSeenLabel(null, now)).toBe("Not seen yet");
  });

  test("names the OS and architecture", () => {
    const environment = Schema.decodeUnknownSync(LinkedEnvironment)({
      id: "env_1",
      name: "build-box",
      hostname: "build-box.local",
      os: "darwin",
      arch: "arm64",
      scuttleVersion: "0.2.0",
      status: "online",
      localServer: "up",
      lastSeenAt: null,
      createdAt: "2026-12-01T00:00:00Z",
    });

    expect(environmentPlatform(environment)).toBe("macOS · arm64");
  });
});

describe("settings nav", () => {
  test("puts Connect & Account and Environments right after General in Workspace", () => {
    const workspace = filterSettingsGroups("").find((group) => group.label === "Workspace");
    expect(workspace?.sections.slice(0, 3).map((section) => section.id)).toEqual([
      "general",
      "cloud",
      "environments",
    ]);
  });

  test("lists Updates, Backend and Developer under System", () => {
    const system = filterSettingsGroups("").find((group) => group.label === "System");
    expect(system?.sections.map((section) => section.label)).toEqual([
      "Updates",
      "Backend",
      "Developer",
    ]);
  });

  test.each([
    { slug: "environment", section: "backend" },
    { slug: "connect", section: "cloud" },
    { slug: "cloud", section: "cloud" },
    { slug: "models", section: "providers" },
    { slug: "nope", section: "general" },
  ])("resolves the /settings/$slug link to $section", ({ slug, section }) => {
    expect(resolveSectionId(slug)).toBe(section);
  });

  test("search for pair or machine lands on Environments", () => {
    expect(visibleSectionIds("pair")).toEqual(["environments"]);
    expect(visibleSectionIds("link machine")).toContain("environments");
  });
});

describe("Connect & Account settings section", () => {
  test("registers the Connect & Account section", () => {
    expect(sectionById("cloud").label).toBe("Connect & Account");
    expect(visibleSectionIds("connect")).toContain("cloud");
  });

  test.each([
    { query: "telemetry", group: "metrics" },
    { query: "sign in", group: "account" },
    { query: "sync", group: "sync" },
    { query: "delete account", group: "danger" },
  ])("search for $query lists the section and lands on $group", ({ query, group }) => {
    expect(visibleSectionIds(query)).toContain("cloud");
    expect(matchingGroupAnchor(sectionById("cloud"), query)).toBe(
      settingsGroupAnchor("cloud", group),
    );
  });
});
