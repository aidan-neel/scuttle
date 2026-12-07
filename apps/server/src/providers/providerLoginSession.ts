import type {
  ProviderLoginSession,
  ProviderLoginSessionId,
  ProviderLoginState,
} from "@scuttle/contracts";
import type { ProviderId } from "@scuttle/shared/ids";
import { loginMessage, type ParsedLoginOutput } from "./loginOutput.ts";
import type { LoginProcess } from "./providerLoginProcess.ts";

export interface LiveLogin {
  readonly id: ProviderLoginSessionId;
  readonly providerId: ProviderId;
  readonly startedAtMs: number;
  readonly expiresAtMs: number;
  state: ProviderLoginState;
  finishedAtMs: number | null;
  process: LoginProcess | null;
  timeoutTimer: ReturnType<typeof setTimeout> | null;
  settleTimer: ReturnType<typeof setTimeout> | null;
}

export const isFinishedState = (state: ProviderLoginState): boolean =>
  state.kind === "connected" || state.kind === "failed" || state.kind === "cancelled";

export const toLoginSession = (live: LiveLogin): ProviderLoginSession => ({
  id: live.id,
  providerId: live.providerId,
  startedAt: new Date(live.startedAtMs).toISOString(),
  expiresAt: new Date(live.expiresAtMs).toISOString(),
  state: live.state,
});

export const stateOnOutput = (
  state: ProviderLoginState,
  parsed: ParsedLoginOutput,
): ProviderLoginState => {
  if (state.kind !== "starting" && state.kind !== "awaiting_user") return state;

  const previous = state.kind === "awaiting_user" ? state : null;
  const merged = {
    url: parsed.url ?? previous?.url ?? null,
    code: parsed.code ?? previous?.code ?? null,
    acceptsCode: parsed.acceptsCode || previous?.acceptsCode === true,
  };
  const found = merged.url !== null || merged.code !== null || merged.acceptsCode;
  if (!found && state.kind === "starting") return state;

  return { kind: "awaiting_user", ...merged, message: loginMessage(merged, parsed.message) };
};

export const settleStarting = (
  state: ProviderLoginState,
  parsed: ParsedLoginOutput,
): ProviderLoginState => {
  if (state.kind !== "starting") return state;
  return {
    kind: "awaiting_user",
    url: parsed.url,
    code: parsed.code,
    acceptsCode: parsed.acceptsCode,
    message: parsed.message,
  };
};
