import { perWorkspace, useWorkspaceTarget } from "@/lib/workspaceScope.ts";
import type { WorkspaceTarget } from "@scuttle/client-runtime";
import { ExternalLink as ExternalLinkIcon, Lock as LockIcon } from "@mynaui/icons-react";
import { describeApiError, resourceValue } from "@scuttle/client-runtime";
import {
  normalizeVaultName,
  VAULT_NAME_PATTERN,
  type AnswerSecretRequestInput,
  type SecretRequest,
} from "@scuttle/contracts";
import { SecretInput, SECRET_FIELD } from "@/components/ui/SecretInput.tsx";
import { useSecretVault } from "@/lib/secretVault.ts";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { getPlatformApi, subscribePlatformEvents } from "@/lib/platformEvents.ts";
import { createResourceCache, useResource } from "@/lib/resourceCache.ts";
import { ASK_CARD } from "./ApprovalCard.tsx";

type AnswerSecret = (request: SecretRequest, input: AnswerSecretRequestInput) => Promise<void>;

const DELIVERY_NOTE = {
  secretRef: "The agent gets a one-use reference. The value never appears in chat or logs.",
  file: "The agent's commands read it from a private file that only your account can open.",
} as const;

function SecretRequestIntro({ request }: { readonly request: SecretRequest }) {
  return (
    <>
      <div className="flex min-w-0 items-center gap-2">
        <Icon icon={LockIcon} className="size-[0.9375rem] shrink-0 text-fg-muted" />
        <p className="min-w-0 truncate text-title font-medium text-fg">{request.label}</p>
      </div>
      <p className="text-label break-words whitespace-pre-line text-fg-secondary">
        {request.reason}
      </p>
      {request.url && (
        <a
          href={request.url}
          tabIndex={0}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-label text-fg-muted underline-offset-2 outline-none hover:text-fg hover:underline focus-visible:shadow-focus"
        >
          Open setup page
          <Icon icon={ExternalLinkIcon} className="size-3.5" />
        </a>
      )}
    </>
  );
}

export function SecretRequestCard({
  request,
  onAnswer,
}: {
  readonly request: SecretRequest;
  readonly onAnswer: AnswerSecret;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [filled, setFilled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const vault = useSecretVault();
  const suggested = normalizeVaultName(
    request.suggestedKey ?? request.label.replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_+|_+$/g, ""),
  );
  const [name, setName] = useState(suggested);
  const [save, setSave] = useState(false);
  const [selectedId, setSelectedId] = useState("");
  const entries = vault.entries ?? [];
  const selected = entries.find((entry) => entry.id === selectedId);
  const match =
    entries.find((entry) => entry.name === suggested) ??
    entries.find((entry) => entry.label === request.label);
  const options = match ? [match, ...entries.filter((entry) => entry !== match)] : entries;
  const duplicate = entries.some((entry) => entry.name === normalizeVaultName(name));
  const invalid = save && (!VAULT_NAME_PATTERN.test(name) || duplicate || !vault.entries);
  const canSubmit = selected !== undefined || (filled && !invalid);

  const send = (input: AnswerSecretRequestInput) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    if (inputRef.current) inputRef.current.value = "";
    setFilled(false);
    void onAnswer(request, input)
      .then(() => {
        if (input.type === "vault" || (input.type === "secret" && input.saveToVault))
          vault.refresh();
      })
      .catch((cause: unknown) => setError(describeApiError(cause, "Could not send the secret.")))
      .finally(() => setBusy(false));
  };

  const decline = () => send({ type: "decline" });

  const submit = () => {
    if (!canSubmit) return;
    if (selected) return send({ type: "vault", vaultSecretId: selected.id });
    const secret = inputRef.current?.value ?? "";
    if (secret.length > 0)
      send({
        type: "secret",
        secret,
        ...(save ? { saveToVault: { name, label: request.label } } : {}),
      });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      submit();
    } else if (event.key === "Escape") {
      event.preventDefault();
      decline();
    }
  };

  return (
    <section
      data-secret-request={request.id}
      aria-label={`Secret requested: ${request.label}`}
      className={ASK_CARD}
    >
      <div className="space-y-2.5 px-2.5 pt-2.5 pb-2">
        <SecretRequestIntro request={request} />
        {options.length > 0 && (
          <select
            aria-label="Use saved secret"
            className={SECRET_FIELD}
            value={selected?.id ?? ""}
            disabled={busy}
            onChange={(event) => {
              setSelectedId(event.target.value);
              setSave(false);
              setFilled(false);
              setError(null);
            }}
          >
            <option value="">{selected ? "Enter a new secret" : "Use saved secret"}</option>
            {options.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name} · {entry.label} {entry.masked}
              </option>
            ))}
          </select>
        )}
        {!selected && (
          <>
            <SecretInput
              key={busy ? "sending" : "editing"}
              aria-label={request.label}
              ref={inputRef}
              onChange={(event) => setFilled(event.target.value.length > 0)}
              onKeyDown={onKeyDown}
              placeholder={request.placeholder ?? "Paste the value"}
              disabled={busy}
            />
            <label className="flex items-center gap-2 text-label text-fg-secondary">
              <input
                type="checkbox"
                disabled={busy || !vault.entries}
                checked={save}
                onChange={(event) => setSave(event.target.checked)}
              />
              Save encrypted in Vault
            </label>
            {save && (
              <>
                <input
                  aria-label="Secret name"
                  value={name}
                  placeholder="Secret name"
                  disabled={busy}
                  autoComplete="off"
                  maxLength={120}
                  onKeyDown={onKeyDown}
                  className={SECRET_FIELD}
                  onChange={(event) => setName(event.target.value)}
                />
                {invalid && (
                  <p role="alert" className="text-label text-danger">
                    {duplicate
                      ? "Name already saved. Choose another name or rotate the secret in Settings."
                      : "Use letters, numbers or underscores, with optional dots or hyphens after the first character."}
                  </p>
                )}
              </>
            )}
          </>
        )}
        {vault.error && (
          <p className="text-label text-fg-muted">
            Vault unavailable.{" "}
            <Button size="sm" variant="ghost" onClick={vault.refresh}>
              Retry
            </Button>
          </p>
        )}
        <p className="text-meta text-fg-faint">{DELIVERY_NOTE[request.delivery]}</p>
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <Button variant="primary" size="md" disabled={busy || !canSubmit} onClick={submit}>
            Send securely
          </Button>
          <Button variant="ghost" size="md" disabled={busy} onClick={decline}>
            Decline
          </Button>
        </div>
        {error !== null && (
          <p role="alert" className="text-label text-danger">
            {error}
          </p>
        )}
      </div>
    </section>
  );
}

const withRequest = (requests: ReadonlyArray<SecretRequest>, next: SecretRequest) => {
  const rest = requests.filter((request) => request.id !== next.id);
  return next.status === "pending" ? [...rest, next] : rest;
};

const SECRET_REQUEST_STALE_MS = 30_000;
const EMPTY_SECRET_REQUESTS: ReadonlyArray<SecretRequest> = [];

function createSecretStore(target: WorkspaceTarget) {
  const secretRequestsCache = createResourceCache<ReadonlyArray<SecretRequest>>({
    fetch: async (threadId) => (await getPlatformApi(target)).listSecretRequests(threadId),
    describeError: (error) => describeApiError(error, "Could not load secret requests."),
  });

  let secretEventSubscribers = 0;
  let stopSecretEvents: (() => void) | null = null;

  const acquireSecretEventStream = () => {
    secretEventSubscribers += 1;
    if (stopSecretEvents === null) {
      stopSecretEvents = subscribePlatformEvents((event) => {
        if (event.kind !== "secret.request.updated") return;
        const targetId = event.request.threadId;
        if (resourceValue(secretRequestsCache.get(targetId)) !== undefined) {
          secretRequestsCache.patch(targetId, (current) => withRequest(current, event.request));
        } else {
          secretRequestsCache.invalidate(targetId);
        }
      }, target);
    }

    return () => {
      secretEventSubscribers -= 1;
      if (secretEventSubscribers > 0) return;

      // A direct tab switch mounts its replacement before this microtask runs.
      queueMicrotask(() => {
        if (secretEventSubscribers > 0 || stopSecretEvents === null) return;
        stopSecretEvents();
        stopSecretEvents = null;
        for (const key of secretRequestsCache.entries().keys()) secretRequestsCache.evict(key);
      });
    };
  };

  return { secretRequestsCache, acquireSecretEventStream };
}
const secretStore = perWorkspace(createSecretStore);

/** Pending secret requests for one thread, kept live from the platform event stream. */
export function useSecretRequests(threadId: string) {
  const target = useWorkspaceTarget();
  const { secretRequestsCache, acquireSecretEventStream } = secretStore(target);
  const state = useResource(secretRequestsCache, threadId, { staleMs: SECRET_REQUEST_STALE_MS });
  const requests = resourceValue(state) ?? EMPTY_SECRET_REQUESTS;

  useEffect(() => acquireSecretEventStream(), [acquireSecretEventStream]);

  const answer: AnswerSecret = async (request, input) => {
    const api = await getPlatformApi(target);
    const updated = await api.answerSecretRequest(threadId, request.id, input);
    secretRequestsCache.patch(threadId, (current) => withRequest(current, updated));
  };

  return { requests, answer };
}

export function SecretRequestCards({
  requests,
  onAnswer,
}: {
  readonly requests: ReadonlyArray<SecretRequest>;
  readonly onAnswer: AnswerSecret;
}) {
  if (requests.length === 0) return null;

  return (
    <div className="flex flex-col gap-3">
      {requests.map((request) => (
        <SecretRequestCard key={request.id} request={request} onAnswer={onAnswer} />
      ))}
    </div>
  );
}
