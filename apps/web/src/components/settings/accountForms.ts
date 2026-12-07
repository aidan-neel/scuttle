import {
  AccountEmail,
  type ChangePasswordInput,
  type CloudUser,
  DISPLAY_NAME_MAX_LENGTH,
  normalizeEmail,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  type UpdateProfileInput,
} from "@scuttle/contracts";
import * as Schema from "effect/Schema";

export type Parsed<Field extends string, Input> =
  | { readonly ok: true; readonly input: Input }
  | { readonly ok: false; readonly field: Field; readonly message: string };

const isEmail = Schema.is(AccountEmail);

const invalid = <Field extends string>(field: Field, message: string) =>
  ({ ok: false, field, message }) as const;

/** Users saved before Connect reported `hasPassword` are email accounts exactly when they have one. */
export const accountHasPassword = (user: CloudUser): boolean =>
  user.hasPassword ?? user.provider === "email";

/** Connect needs an email on the account before it will store a password. */
export const canSetPassword = (user: CloudUser): boolean =>
  accountHasPassword(user) || user.email !== null;

export const parseDisplayName = (
  user: CloudUser,
  draft: string,
): Parsed<"name", UpdateProfileInput> => {
  const trimmed = draft.trim();
  const displayName = trimmed === "" ? null : trimmed;
  if (displayName !== null && displayName.length > DISPLAY_NAME_MAX_LENGTH) {
    return invalid("name", `Keep the name to ${DISPLAY_NAME_MAX_LENGTH} characters.`);
  }
  if (displayName === user.name) {
    return invalid(
      "name",
      displayName === null ? "Enter a display name." : "That is already your display name.",
    );
  }

  return { ok: true, input: { displayName } };
};

export const parseEmailChange = (
  user: CloudUser,
  draft: { readonly email: string; readonly currentPassword: string },
): Parsed<"email" | "currentPassword", UpdateProfileInput> => {
  const email = normalizeEmail(draft.email);
  if (!isEmail(email)) return invalid("email", "Enter a valid email address.");
  if (email === user.email) return invalid("email", "That is already your email.");
  if (!accountHasPassword(user)) return { ok: true, input: { email } };
  if (draft.currentPassword === "") {
    return invalid("currentPassword", "Enter your current password to confirm.");
  }

  return { ok: true, input: { email, currentPassword: draft.currentPassword } };
};

export const parsePasswordChange = (
  user: CloudUser,
  draft: { readonly currentPassword: string; readonly newPassword: string },
): Parsed<"currentPassword" | "newPassword", ChangePasswordInput> => {
  const hasPassword = accountHasPassword(user);
  if (hasPassword && draft.currentPassword === "") {
    return invalid("currentPassword", "Enter your current password.");
  }
  if (draft.newPassword.length < PASSWORD_MIN_LENGTH) {
    return invalid("newPassword", `Use at least ${PASSWORD_MIN_LENGTH} characters.`);
  }
  if (draft.newPassword.length > PASSWORD_MAX_LENGTH) {
    return invalid("newPassword", `Use ${PASSWORD_MAX_LENGTH} characters or fewer.`);
  }
  if (hasPassword && draft.newPassword === draft.currentPassword) {
    return invalid("newPassword", "Choose a password you are not using now.");
  }

  return {
    ok: true,
    input: hasPassword
      ? { currentPassword: draft.currentPassword, newPassword: draft.newPassword }
      : { newPassword: draft.newPassword },
  };
};
