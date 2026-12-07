import { describe, expect, test } from "bun:test";
import { ServerFetchError } from "@scuttle/client-runtime";
import {
  type AuthError,
  errorAfterEdit,
  parseAuthDraft,
  passwordProgress,
  rejectedField,
} from "../../../src/components/account/authForm.ts";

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

describe("passwordProgress", () => {
  test("is empty and unmet before typing", () => {
    expect(passwordProgress("")).toEqual({ met: false, remaining: 8, fraction: 0 });
  });

  test("fills toward the minimum and is met at 8 characters", () => {
    expect(passwordProgress("hunt")).toEqual({ met: false, remaining: 4, fraction: 0.5 });
    expect(passwordProgress("hunter22")).toEqual({ met: true, remaining: 0, fraction: 1 });
    expect(passwordProgress("x".repeat(40)).fraction).toBe(1);
  });
});

describe("errorAfterEdit", () => {
  const emailError: AuthError = { kind: "field", field: "email", message: "Enter a valid email." };
  const rejected: AuthError = { kind: "server", field: "password", message: "No match." };

  test("clears a field error once that field is edited", () => {
    expect(errorAfterEdit(emailError, "email")).toBeNull();
  });

  test("keeps a field error while another field is edited", () => {
    expect(errorAfterEdit(emailError, "password")).toBe(emailError);
  });

  test("clears a server error on any edit", () => {
    expect(errorAfterEdit(rejected, "email")).toBeNull();
  });
});

describe("rejectedField", () => {
  const failure = (status?: number) =>
    new ServerFetchError({
      endpoint: "/api/cloud/signin/password",
      ...(status === undefined ? {} : { status }),
      cause: new Error("x"),
    });

  test("points wrong credentials at the password", () => {
    expect(rejectedField(failure(401))).toBe("password");
  });

  test("points an address that already has an account at the email", () => {
    expect(rejectedField(failure(409))).toBe("email");
  });

  test("leaves lockouts, server faults and lost requests to the form", () => {
    expect(rejectedField(failure(429))).toBeNull();
    expect(rejectedField(failure(502))).toBeNull();
    expect(rejectedField(failure())).toBeNull();
    expect(rejectedField(new Error("offline"))).toBeNull();
  });
});
