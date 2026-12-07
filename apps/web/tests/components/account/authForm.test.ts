import { describe, expect, test } from "bun:test";
import { parseAuthDraft } from "../../../src/components/account/authForm.ts";

const draft = {
  mode: "sign-in",
  email: "mona@example.com",
  password: "hunter2",
  name: "",
} as const;

describe("parseAuthDraft", () => {
  test("trims the email and accepts any non-empty password when signing in", () => {
    expect(parseAuthDraft({ ...draft, email: "  mona@example.com " })).toEqual({
      ok: true,
      input: { mode: "sign-in", email: "mona@example.com", password: "hunter2" },
    });
  });

  test.each([
    { email: "mona", field: "email" },
    { email: "mona@example", field: "email" },
    { email: "", field: "email" },
  ])("rejects $email as an email address", ({ email, field }) => {
    expect(parseAuthDraft({ ...draft, email })).toMatchObject({ ok: false, field });
  });

  test("asks for a password when it is empty or longer than 128 characters", () => {
    expect(parseAuthDraft({ ...draft, password: "" })).toMatchObject({
      ok: false,
      field: "password",
    });
    expect(parseAuthDraft({ ...draft, password: "x".repeat(129) })).toMatchObject({
      ok: false,
      field: "password",
    });
  });

  test("requires 8 characters when creating an account", () => {
    expect(parseAuthDraft({ ...draft, mode: "sign-up", password: "1234567" })).toEqual({
      ok: false,
      field: "password",
      message: "Use at least 8 characters.",
    });
  });

  test("sends the trimmed name only when one was given", () => {
    const signUp = { ...draft, mode: "sign-up", password: "12345678" } as const;

    expect(parseAuthDraft(signUp)).toEqual({
      ok: true,
      input: { mode: "sign-up", email: "mona@example.com", password: "12345678" },
    });
    expect(parseAuthDraft({ ...signUp, name: "  Mona  " })).toEqual({
      ok: true,
      input: { mode: "sign-up", email: "mona@example.com", password: "12345678", name: "Mona" },
    });
  });
});
