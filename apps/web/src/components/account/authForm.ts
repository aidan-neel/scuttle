import {
  AccountEmail,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  type PasswordSignInInput,
} from "@scuttle/contracts";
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

export const AUTH_COPY: Record<
  AuthMode,
  {
    readonly submit: string;
    readonly busy: string;
    readonly switchPrompt: string;
    readonly switchLabel: string;
  }
> = {
  "sign-in": {
    submit: "Sign in",
    busy: "Signing in…",
    switchPrompt: "New to Scuttle Cloud?",
    switchLabel: "Create account",
  },
  "sign-up": {
    submit: "Create account",
    busy: "Creating account…",
    switchPrompt: "Already have an account?",
    switchLabel: "Sign in",
  },
};
