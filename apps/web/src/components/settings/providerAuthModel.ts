import type {
  ProviderApiKeySpec,
  ProviderApiKeySummary,
  ProviderAuthInfo,
  ProviderLoginFailureReason,
  ProviderKind,
  ProviderLoginState,
} from "@scuttle/contracts";

export type AuthTone = "success" | "warning" | "danger" | "neutral" | "pending";

export interface AuthBadge {
  readonly tone: AuthTone;
  readonly label: string;
  readonly detail: string | null;
}

/** What the sign-in dialog shows: the server's login state, or why it lost track of it. */
export type LoginView =
  | ProviderLoginState
  | { readonly kind: "request_failed"; readonly message: string }
  | { readonly kind: "replaced" };

export type AuthPanel =
  | { readonly kind: "checking" }
  | { readonly kind: "disabled" }
  | { readonly kind: "not_installed"; readonly command: string | null }
  | {
      readonly kind: "error";
      readonly message: string;
      readonly apiKey: ProviderApiKeySpec | null;
    }
  | {
      readonly kind: "signed_out";
      readonly login: "cli" | "terminal" | "none";
      readonly command: string | null;
      readonly apiKey: ProviderApiKeySpec | null;
    }
  | {
      readonly kind: "connected_account";
      readonly account: string | null;
      readonly reauthenticate: boolean;
      readonly signOut: boolean;
      readonly apiKey: ProviderApiKeySpec | null;
    }
  | {
      readonly kind: "connected_api_key";
      readonly key: ProviderApiKeySummary | null;
      readonly spec: ProviderApiKeySpec | null;
      readonly signOut: boolean;
    };

const apiKeyHint = (key: ProviderApiKeySummary | null): string =>
  key === null ? "API key" : `API key ${key.masked}`;

export const authBadge = (info: ProviderAuthInfo): AuthBadge => {
  const status = info.status;
  switch (status.kind) {
    case "checking":
      return { tone: "pending", label: "Checking…", detail: null };
    case "disabled":
      return { tone: "neutral", label: "Disabled", detail: null };
    case "not_installed":
      return { tone: "neutral", label: "Not installed", detail: null };
    case "error":
      return { tone: "danger", label: "Needs attention", detail: null };
    case "signed_out":
      return { tone: "warning", label: "Not signed in", detail: null };
    case "connected":
      return {
        tone: "success",
        label: "Connected",
        detail: status.method === "api_key" ? apiKeyHint(info.apiKey) : status.account,
      };
  }
};

export const canSignInFromRow = (info: ProviderAuthInfo): boolean =>
  info.status.kind === "signed_out" && info.capabilities.login.kind === "cli";

export const authPanel = (info: ProviderAuthInfo, setupHint: string | null): AuthPanel => {
  const { status, capabilities } = info;
  const login = capabilities.login;
  const command = login.kind === "none" ? null : login.command;
  const canSignOut = capabilities.signOut || info.apiKey !== null;

  switch (status.kind) {
    case "checking":
    case "disabled":
      return { kind: status.kind };
    case "not_installed":
      return { kind: "not_installed", command: capabilities.installCommand ?? setupHint };
    case "error":
      return { kind: "error", message: status.message, apiKey: capabilities.apiKey };
    case "signed_out":
      return { kind: "signed_out", login: login.kind, command, apiKey: capabilities.apiKey };
    case "connected":
      return status.method === "api_key"
        ? {
            kind: "connected_api_key",
            key: info.apiKey,
            spec: capabilities.apiKey,
            signOut: canSignOut,
          }
        : {
            kind: "connected_account",
            account: status.account,
            reauthenticate: login.kind === "cli",
            signOut: canSignOut,
            apiKey: capabilities.apiKey,
          };
  }
};

export const isLoginSettled = (state: ProviderLoginState): boolean =>
  state.kind === "connected" || state.kind === "failed" || state.kind === "cancelled";

export const isLoginCancellable = (state: ProviderLoginState): boolean =>
  !isLoginSettled(state) && state.kind !== "verifying";

export const isLoginRetryable = (view: LoginView): boolean =>
  view.kind === "failed" ||
  view.kind === "cancelled" ||
  view.kind === "request_failed" ||
  view.kind === "replaced";

export const loginProgress = (view: LoginView): string => {
  switch (view.kind) {
    case "starting":
      return "Getting ready";
    case "awaiting_user":
      return "Step 1 of 2";
    case "verifying":
      return "Step 2 of 2";
    case "connected":
      return "All set";
    case "failed":
    case "cancelled":
    case "request_failed":
    case "replaced":
      return "Not finished";
  }
};

const API_KEY_HELP: Partial<Record<ProviderKind, string>> = {
  "mistral-vibe": "Create a 32-character Mistral API key in Code › Extensions › Vibe CLI.",
};

export const apiKeyHelp = (kind: ProviderKind): string | null => API_KEY_HELP[kind] ?? null;

const FAILURE_COPY: Record<ProviderLoginFailureReason, (name: string) => string> = {
  spawn: (name) => `Couldn't start the ${name} CLI. Check that it is installed, then try again.`,
  exited: (name) => `The ${name} CLI stopped before sign-in finished.`,
  timeout: () => "Sign-in timed out before the browser step finished.",
  not_authenticated: (name) => `${name} didn't confirm the sign-in.`,
};

export const loginFailureCopy = (
  state: Extract<ProviderLoginState, { kind: "failed" }>,
  name: string,
): { readonly title: string; readonly detail: string | null } => {
  const title = FAILURE_COPY[state.reason](name);
  const detail = state.message.trim();

  return { title, detail: detail === "" || detail === title ? null : detail };
};

export const loginAnnouncement = (view: LoginView, name: string): string => {
  switch (view.kind) {
    case "starting":
      return `Starting ${name} sign-in`;
    case "awaiting_user":
      return "Waiting for browser confirmation";
    case "verifying":
      return `Confirming your ${name} account`;
    case "connected":
      return `Connected to ${name}`;
    case "failed":
      return `Sign-in failed. ${loginFailureCopy(view, name).title}`;
    case "cancelled":
      return "Sign-in cancelled";
    case "request_failed":
      return `Sign-in failed. ${view.message}`;
    case "replaced":
      return "A newer sign-in replaced this one";
  }
};

export const urlHost = (url: string | null): string | null => {
  if (url === null) return null;
  const parsed = URL.parse(url);

  return parsed === null ? null : parsed.host.replace(/^www\./, "");
};

export const formatSavedAt = (savedAt: string, now: Date): string => {
  const date = new Date(savedAt);
  if (Number.isNaN(date.getTime())) return "";
  const sameYear = date.getFullYear() === now.getFullYear();

  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  });
};
