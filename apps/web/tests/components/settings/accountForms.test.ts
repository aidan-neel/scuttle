import { describe, expect, test } from "bun:test";
import { CloudUser } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import {
  accountHasPassword,
  canSetPassword,
  parseDisplayName,
  parseEmailChange,
  parsePasswordChange,
} from "../../../src/components/settings/accountForms.ts";

const decodeUser = Schema.decodeUnknownSync(CloudUser);

const EMAIL_USER = decodeUser({
  id: "u_1",
  login: "mona",
  name: "Mona",
  avatarUrl: null,
  createdAt: "2026-12-01T00:00:00Z",
  provider: "email",
  email: "mona@example.com",
});

const GITHUB_USER = decodeUser({
  id: "u_2",
  login: "octocat",
  name: null,
  avatarUrl: null,
  createdAt: "2026-12-01T00:00:00Z",
});

describe("accountHasPassword", () => {
  test("trusts hasPassword when Connect sends it and falls back to the provider", () => {
    expect(accountHasPassword(EMAIL_USER)).toBe(true);
    expect(accountHasPassword(GITHUB_USER)).toBe(false);
    expect(accountHasPassword({ ...GITHUB_USER, hasPassword: true })).toBe(true);
  });
});

describe("parseDisplayName", () => {
  test("trims the name and rejects too long or unchanged names", () => {
    expect(parseDisplayName(EMAIL_USER, "  Lisa ")).toEqual({
      ok: true,
      input: { displayName: "Lisa" },
    });
    expect(parseDisplayName(EMAIL_USER, "x".repeat(120)).ok).toBe(true);
    expect(parseDisplayName(EMAIL_USER, "x".repeat(121)).ok).toBe(false);
    expect(parseDisplayName(EMAIL_USER, "Mona ")).toMatchObject({ ok: false, field: "name" });
  });

  test("clears a set name when left blank and rejects blank when no name is set", () => {
    expect(parseDisplayName(EMAIL_USER, "   ")).toEqual({ ok: true, input: { displayName: null } });
    expect(parseDisplayName(GITHUB_USER, "")).toMatchObject({ ok: false, field: "name" });
  });
});

describe("parseEmailChange", () => {
  test("normalizes the email and requires the current password on a password account", () => {
    expect(
      parseEmailChange(EMAIL_USER, { email: " Lisa@Example.com", currentPassword: "" }),
    ).toEqual({
      ok: false,
      field: "currentPassword",
      message: "Enter your current password to confirm.",
    });
    expect(
      parseEmailChange(EMAIL_USER, { email: "Lisa@Example.com", currentPassword: "pw" }),
    ).toEqual({ ok: true, input: { email: "lisa@example.com", currentPassword: "pw" } });
  });

  test("sends only the email for an account without a password", () => {
    expect(parseEmailChange(GITHUB_USER, { email: "o@example.com", currentPassword: "" })).toEqual({
      ok: true,
      input: { email: "o@example.com" },
    });
  });

  test("rejects an invalid or unchanged email", () => {
    expect(parseEmailChange(EMAIL_USER, { email: "nope", currentPassword: "pw" })).toMatchObject({
      field: "email",
    });
    expect(
      parseEmailChange(EMAIL_USER, { email: "MONA@example.com", currentPassword: "pw" }),
    ).toMatchObject({ field: "email", message: "That is already your email." });
  });
});

describe("parsePasswordChange", () => {
  test("requires the current password and a new one of at least 8 characters", () => {
    expect(
      parsePasswordChange(EMAIL_USER, { currentPassword: "", newPassword: "longenough" }),
    ).toMatchObject({ field: "currentPassword" });
    expect(
      parsePasswordChange(EMAIL_USER, { currentPassword: "old-pass", newPassword: "short" }),
    ).toMatchObject({ field: "newPassword" });
    expect(
      parsePasswordChange(EMAIL_USER, { currentPassword: "old-pass", newPassword: "old-pass" }),
    ).toMatchObject({ field: "newPassword" });
    expect(
      parsePasswordChange(EMAIL_USER, { currentPassword: "old-pass", newPassword: "new-pass-1" }),
    ).toEqual({ ok: true, input: { currentPassword: "old-pass", newPassword: "new-pass-1" } });
  });

  test("sets a first password without asking for a current one", () => {
    expect(
      parsePasswordChange(GITHUB_USER, { currentPassword: "", newPassword: "first-pass" }),
    ).toEqual({ ok: true, input: { newPassword: "first-pass" } });
  });
});

describe("canSetPassword", () => {
  test("needs an email on the account unless it already has a password", () => {
    expect(canSetPassword(EMAIL_USER)).toBe(true);
    expect(canSetPassword(GITHUB_USER)).toBe(false);
    expect(canSetPassword({ ...GITHUB_USER, email: "o@example.com" })).toBe(true);
  });
});
