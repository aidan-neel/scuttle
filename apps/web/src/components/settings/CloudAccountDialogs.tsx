import { type CloudUser, DISPLAY_NAME_MAX_LENGTH } from "@scuttle/contracts";
import { useId, useRef, useState } from "react";
import { AuthInput, PasswordField } from "@/components/account/AuthFields.tsx";
import { AccountFormDialog } from "./AccountFormDialog.tsx";
import {
  accountHasPassword,
  parseDisplayName,
  parseEmailChange,
  parsePasswordChange,
} from "./accountForms.ts";
import { getCloudApi } from "./cloudClient.ts";

export type AccountEdit = "name" | "email" | "password";

interface EditDialogProps {
  readonly user: CloudUser;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

type FieldError<Field extends string> = { readonly field: Field; readonly message: string } | null;

/** Each failed submit bumps `attempt`, which shakes the field that failed. */
function useFieldError<Field extends string>() {
  const [error, setError] = useState<FieldError<Field>>(null);
  const [attempt, setAttempt] = useState(0);

  return {
    attempt,
    messageFor: (field: Field) => (error?.field === field ? error.message : null),
    fail: (field: Field, message: string) => {
      setError({ field, message });
      setAttempt((count) => count + 1);
    },
    clear: (field: Field) => setError((current) => (current?.field === field ? null : current)),
    reset: () => setError(null),
  };
}

function DisplayNameDialog({ user, open, onOpenChange }: EditDialogProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(user.name ?? "");
  const errors = useFieldError<"name">();

  const prepare = () => {
    const parsed = parseDisplayName(user, name);
    if (!parsed.ok) {
      errors.fail(parsed.field, parsed.message);
      return null;
    }

    return async () => (await getCloudApi()).updateProfile(parsed.input);
  };

  return (
    <AccountFormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Edit display name"
      description="Shown in Scuttle and on the machines you link. Leave it empty to use your username."
      submitLabel="Save"
      failureText="Could not update your display name."
      initialFocus={inputRef}
      prepare={prepare}
      onReset={() => {
        setName(user.name ?? "");
        errors.reset();
      }}
    >
      <AuthInput
        label="Display name"
        inputRef={inputRef}
        name="displayName"
        autoComplete="name"
        maxLength={DISPLAY_NAME_MAX_LENGTH}
        value={name}
        error={errors.messageFor("name")}
        attempt={errors.attempt}
        onChange={(event) => {
          setName(event.target.value);
          errors.clear("name");
        }}
      />
    </AccountFormDialog>
  );
}

function EmailDialog({ user, open, onOpenChange }: EditDialogProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [email, setEmail] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [revealed, setRevealed] = useState(false);
  const errors = useFieldError<"email" | "currentPassword">();
  const ruleId = useId();
  const hasPassword = accountHasPassword(user);

  const prepare = () => {
    const parsed = parseEmailChange(user, { email, currentPassword });
    if (!parsed.ok) {
      errors.fail(parsed.field, parsed.message);
      return null;
    }

    return async () => (await getCloudApi()).updateProfile(parsed.input);
  };

  return (
    <AccountFormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={user.email === null ? "Add email" : "Change email"}
      description={
        user.email === null
          ? "Add an email address to your Scuttle Connect account."
          : `Your account uses ${user.email}. Enter the address you want to use instead.`
      }
      submitLabel={user.email === null ? "Add email" : "Change email"}
      failureText="Could not change your email."
      initialFocus={inputRef}
      prepare={prepare}
      onReset={() => {
        setEmail("");
        setCurrentPassword("");
        setRevealed(false);
        errors.reset();
      }}
    >
      <AuthInput
        label="New email"
        inputRef={inputRef}
        type="email"
        name="email"
        autoComplete="email"
        inputMode="email"
        placeholder="you@example.com"
        value={email}
        error={errors.messageFor("email")}
        attempt={errors.attempt}
        onChange={(event) => {
          setEmail(event.target.value);
          errors.clear("email");
        }}
      />
      {hasPassword && (
        <PasswordField
          label="Current password"
          name="currentPassword"
          signUp={false}
          ruleId={ruleId}
          revealed={revealed}
          onRevealedChange={setRevealed}
          value={currentPassword}
          error={errors.messageFor("currentPassword")}
          attempt={errors.attempt}
          onChange={(event) => {
            setCurrentPassword(event.target.value);
            errors.clear("currentPassword");
          }}
        />
      )}
    </AccountFormDialog>
  );
}

function PasswordDialog({ user, open, onOpenChange }: EditDialogProps) {
  const currentRef = useRef<HTMLInputElement>(null);
  const nextRef = useRef<HTMLInputElement>(null);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [revealCurrent, setRevealCurrent] = useState(false);
  const [revealNew, setRevealNew] = useState(false);
  const errors = useFieldError<"currentPassword" | "newPassword">();
  const currentRuleId = useId();
  const newRuleId = useId();
  const hasPassword = accountHasPassword(user);

  const prepare = () => {
    const parsed = parsePasswordChange(user, { currentPassword, newPassword });
    if (!parsed.ok) {
      errors.fail(parsed.field, parsed.message);
      return null;
    }

    return async () => (await getCloudApi()).changePassword(parsed.input);
  };

  return (
    <AccountFormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={hasPassword ? "Change password" : "Set password"}
      description={
        hasPassword
          ? "You stay signed in here. Other devices sign out and need the new password."
          : "Add a password so you can also sign in with your email."
      }
      submitLabel={hasPassword ? "Change password" : "Set password"}
      failureText="Could not change your password."
      initialFocus={hasPassword ? currentRef : nextRef}
      prepare={prepare}
      onReset={() => {
        setCurrentPassword("");
        setNewPassword("");
        setRevealCurrent(false);
        setRevealNew(false);
        errors.reset();
      }}
    >
      {hasPassword && (
        <PasswordField
          label="Current password"
          name="currentPassword"
          inputRef={currentRef}
          signUp={false}
          ruleId={currentRuleId}
          revealed={revealCurrent}
          onRevealedChange={setRevealCurrent}
          value={currentPassword}
          error={errors.messageFor("currentPassword")}
          attempt={errors.attempt}
          onChange={(event) => {
            setCurrentPassword(event.target.value);
            errors.clear("currentPassword");
          }}
        />
      )}
      <PasswordField
        label="New password"
        name="newPassword"
        inputRef={nextRef}
        signUp
        ruleId={newRuleId}
        revealed={revealNew}
        onRevealedChange={setRevealNew}
        value={newPassword}
        error={errors.messageFor("newPassword")}
        attempt={errors.attempt}
        onChange={(event) => {
          setNewPassword(event.target.value);
          errors.clear("newPassword");
        }}
      />
    </AccountFormDialog>
  );
}

export function AccountEditDialogs({
  user,
  editing,
  onEditingChange,
}: {
  readonly user: CloudUser;
  readonly editing: AccountEdit | null;
  readonly onEditingChange: (editing: AccountEdit | null) => void;
}) {
  const props = (edit: AccountEdit) => ({
    user,
    open: editing === edit,
    onOpenChange: (open: boolean) => onEditingChange(open ? edit : null),
  });

  return (
    <>
      <DisplayNameDialog {...props("name")} />
      <EmailDialog {...props("email")} />
      <PasswordDialog {...props("password")} />
    </>
  );
}
