import { perWorkspace, useWorkspaceTarget } from "@/lib/workspaceScope.ts";
import type { WorkspaceTarget } from "@scuttle/client-runtime";
import { ExternalLink as ExternalLinkIcon, Lock as LockIcon } from "@mynaui/icons-react";
import { describeApiError, resourceValue } from "@scuttle/client-runtime";
import type { AnswerSecretRequestInput, SecretRequest } from "@scuttle/contracts";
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
  const inputId = `secret-${request.id}`;

  const send = (input: AnswerSecretRequestInput) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    void onAnswer(request, input)
      .then(() => {
        if (inputRef.current) inputRef.current.value = "";
        setFilled(false);
      })
      .catch((cause: unknown) => setError(describeApiError(cause, "Could not send the secret.")))
      .finally(() => setBusy(false));
  };

  const decline = () => send({ type: "decline" });

  const submit = () => {
    const secret = inputRef.current?.value ?? "";
    if (secret.length > 0) send({ type: "secret", secret });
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
        <label htmlFor={inputId} className="sr-only">
          {request.label}
        </label>
        <input
          id={inputId}
          type="password"
          ref={inputRef}
          onChange={(event) => setFilled(event.target.value.length > 0)}
          onKeyDown={onKeyDown}
          placeholder={request.placeholder ?? "Paste the value"}
          disabled={busy}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          data-1p-ignore=""
          data-lpignore="true"
          className="h-8 w-full rounded-control bg-chrome px-2.5 font-mono text-label text-fg shadow-raised outline-none placeholder:font-sans placeholder:text-fg-faint focus:shadow-focus disabled:opacity-60"
        />
        <p className="text-meta text-fg-faint">{DELIVERY_NOTE[request.delivery]}</p>
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <Button variant="primary" size="md" disabled={busy || !filled} onClick={submit}>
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
