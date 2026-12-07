import * as Schema from "effect/Schema";
import type { CloudAccountLoad } from "./cloudAccount.ts";

const GATE_KEY = "scuttle.authGate.v1";

export const AuthGateChoice = Schema.Literals(["account", "guest"]);
export type AuthGateChoice = typeof AuthGateChoice.Type;

const isAuthGateChoice = Schema.is(AuthGateChoice);

export const readAuthGateChoice = (): AuthGateChoice | null => {
  try {
    const raw = localStorage.getItem(GATE_KEY);
    return isAuthGateChoice(raw) ? raw : null;
  } catch {
    return null;
  }
};

export const writeAuthGateChoice = (choice: AuthGateChoice): void => {
  try {
    localStorage.setItem(GATE_KEY, choice);
  } catch {
    // Without storage the gate shows again next launch, which is the safe default.
  }
};

export type GateView = "app" | "gate" | "wait";

export interface GateInput {
  readonly choice: AuthGateChoice | null;
  readonly load: CloudAccountLoad;
  readonly patienceSpent: boolean;
}

/** Any stored choice enters at once; otherwise the gate waits for status and fails open. */
export const resolveGateView = ({ choice, load, patienceSpent }: GateInput): GateView => {
  if (choice !== null) return "app";

  switch (load.kind) {
    case "loading":
      return patienceSpent ? "app" : "wait";
    case "failed":
      return "app";
    case "ready":
      return load.status.account.kind === "signed-in" ? "app" : "gate";
  }
};

export const choiceToRemember = (
  choice: AuthGateChoice | null,
  load: CloudAccountLoad,
): AuthGateChoice | null =>
  choice === null && load.kind === "ready" && load.status.account.kind === "signed-in"
    ? "account"
    : null;
