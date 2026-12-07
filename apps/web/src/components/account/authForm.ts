import {
  AccountEmail,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  type PasswordSignInInput,
} from "@scuttle/contracts";
import { ServerFetchError } from "@scuttle/client-runtime";
import * as Schema from "effect/Schema";

export type AuthMode = PasswordSignInInput["mode"];

export interface AuthDraft {
  readonly mode: AuthMode;
  readonly email: string;
  readonly password: string;
  readonly name: string;
}

export type AuthField = "email" | "password" | "name";

export type ParsedAuthDraft =
  | { readonly ok: true; readonly input: PasswordSignInInput }
  | { readonly ok: false; readonly field: AuthField; readonly message: string };

export type AuthError =
  | { readonly kind: "field"; readonly field: AuthField; readonly message: string }
  | {
      readonly kind: "server";
      readonly field: "email" | "password" | null;
      readonly message: string;
    }
  | null;

const NAME_MAX_LENGTH = 100;

const isEmail = Schema.is(AccountEmail);

const invalid = (field: AuthField, message: string): ParsedAuthDraft => ({
  ok: false,
  field,
  message,
});

/** Mirrors the cloud's rules so most mistakes surface before a round trip. */
export const parseAuthDraft = ({ mode, email, password, name }: AuthDraft): ParsedAuthDraft => {
  const trimmedEmail = email.trim();
  if (!isEmail(trimmedEmail)) return invalid("email", "Enter a valid email address.");
  if (password.length === 0) return invalid("password", "Enter your password.");
  if (password.length > PASSWORD_MAX_LENGTH) {
    return invalid("password", `Use ${PASSWORD_MAX_LENGTH} characters or fewer.`);
  }
  if (mode === "sign-in") {
    return { ok: true, input: { mode, email: trimmedEmail, password } };
  }

  if (password.length < PASSWORD_MIN_LENGTH) {
    return invalid("password", `Use at least ${PASSWORD_MIN_LENGTH} characters.`);
  }
  const trimmedName = name.trim();
  if (trimmedName.length > NAME_MAX_LENGTH) {
    return invalid("name", `Keep the name to ${NAME_MAX_LENGTH} characters.`);
  }

  const input: PasswordSignInInput =
    trimmedName === ""
      ? { mode, email: trimmedEmail, password }
      : { mode, email: trimmedEmail, password, name: trimmedName };

  return { ok: true, input };
};

/** A field error clears once its field is edited; a server error clears on any edit. */
export const errorAfterEdit = (error: AuthError, edited: AuthField): AuthError =>
  error === null || error.kind === "server" || error.field === edited ? null : error;

const REJECTED_FIELD: Partial<Record<number, "email" | "password">> = {
  401: "password",
  409: "email",
};

/**
 * The field a cloud refusal is about: wrong credentials point at the password, an address that
 * already has an account at the email. Anything else, such as a lockout or a request that never
 * landed, belongs to the form.
 */
export const rejectedField = (cause: unknown): "email" | "password" | null =>
  cause instanceof ServerFetchError && cause.status !== undefined
    ? (REJECTED_FIELD[cause.status] ?? null)
    : null;

export interface PasswordProgress {
  readonly met: boolean;
  readonly remaining: number;
  readonly fraction: number;
}

export const passwordProgress = (password: string): PasswordProgress => {
  const remaining = Math.max(0, PASSWORD_MIN_LENGTH - password.length);

  return {
    met: remaining === 0,
    remaining,
    fraction: Math.min(1, password.length / PASSWORD_MIN_LENGTH),
  };
};

export const AUTH_MODES: ReadonlyArray<AuthMode> = ["sign-in", "sign-up"];

export const AUTH_COPY: Record<
  AuthMode,
  {
    readonly tab: string;
    readonly submit: string;
    readonly busy: string;
    readonly done: string;
    readonly failure: string;
  }
> = {
  "sign-in": {
    tab: "Sign in",
    submit: "Sign in",
    busy: "Signing in…",
    done: "Signed in",
    failure: "Could not sign in.",
  },
  "sign-up": {
    tab: "Create account",
    submit: "Create account",
    busy: "Creating account…",
    done: "Account created",
    failure: "Could not create the account.",
  },
};
