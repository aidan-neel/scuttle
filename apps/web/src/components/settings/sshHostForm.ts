import { type SshFailureReason, SshHostInput } from "@scuttle/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export interface SshFormValues {
  readonly label: string;
  readonly target: string;
  readonly port: string;
  readonly identityFile: string;
}

export type SshFormField = keyof SshFormValues;

export const EMPTY_SSH_FORM: SshFormValues = { label: "", target: "", port: "", identityFile: "" };

export const toSshFormValues = (input: SshHostInput): SshFormValues => ({
  label: input.label,
  target: input.target,
  port: input.port === undefined ? "" : String(input.port),
  identityFile: input.identityFile ?? "",
});

export type SshFormResult =
  | { readonly kind: "ok"; readonly input: SshHostInput }
  | {
      readonly kind: "invalid";
      readonly errors: Partial<Record<SshFormField, string>>;
    };

const decodeInput = Schema.decodeUnknownOption(SshHostInput);
const TARGET = /^(?:[A-Za-z0-9._-]+@)?[A-Za-z0-9][A-Za-z0-9._:-]*$/;

export const parseSshForm = (values: SshFormValues): SshFormResult => {
  const label = values.label.trim();
  const target = values.target.trim();
  const port = values.port.trim();
  const identityFile = values.identityFile.trim();
  const errors: Partial<Record<SshFormField, string>> = {};

  if (target.length === 0) errors.target = "Enter a host, such as aidan@macbook-air.local.";
  else if (target.length > 255 || !TARGET.test(target)) {
    errors.target = "Use user@host or a host name from your SSH config, with no spaces.";
  }
  if (label.length > 80) errors.label = "Keep the name under 80 characters.";
  const portNumber = Number(port);
  if (port !== "" && (!/^\d+$/.test(port) || portNumber < 1 || portNumber > 65535)) {
    errors.port = "Port must be a whole number from 1 to 65535.";
  }
  if (identityFile !== "" && (identityFile.startsWith("-") || /[\r\n\0]/.test(identityFile))) {
    errors.identityFile = "Enter a key file path, such as ~/.ssh/id_ed25519.";
  }
  if (Object.keys(errors).length > 0) return { kind: "invalid", errors };

  const decoded = decodeInput({
    label: label === "" ? target : label,
    target,
    ...(port === "" ? {} : { port: portNumber }),
    ...(identityFile === "" ? {} : { identityFile }),
  });
  if (Option.isNone(decoded))
    return { kind: "invalid", errors: { target: "Check the host details." } };

  return { kind: "ok", input: decoded.value };
};

export const SSH_FAILURE_GUIDANCE: Readonly<Record<SshFailureReason, string>> = {
  host_key_unknown:
    "This Mac's host key is not trusted yet. Run `ssh <target>` once in a terminal and accept the key, then test again.",
  host_key_changed:
    "The Mac's host key changed since you last connected. Check that it is the right machine, update ~/.ssh/known_hosts, then test again.",
  auth: "SSH refused the login. Add your public key to the Mac's ~/.ssh/authorized_keys, or set the key file here.",
  resolve:
    "The host name did not resolve. Check the spelling, or use an IP address or an alias from ~/.ssh/config.",
  connect:
    "The Mac did not answer. Turn on Remote Login in System Settings → General → Sharing, and check the port.",
  windows_host: "This host runs Windows. iOS Simulators need a Mac.",
  node_missing:
    "Node.js 22 or newer is missing on the Mac. Install it from nodejs.org, then test again.",
  unsupported_host:
    "This host cannot run simulators. Use a Mac with Xcode, or a machine with the Android SDK.",
  failed: "The connection test failed.",
};
