import type { EnvironmentId } from "@scuttle/contracts";
import type { RemoteTransportError } from "./EnvironmentTransport.ts";
import type { RemoteEnvironmentClient } from "./RemoteEnvironmentClient.ts";
import { EnvironmentMoveError, type ThreadHost } from "./threadHost.ts";

export const remoteThreadHost = (
  client: RemoteEnvironmentClient["Service"],
  environmentId: EnvironmentId,
): ThreadHost<RemoteTransportError> => ({
  exportThread: (threadId) => client.exportHandoff(environmentId, threadId),
  importThread: (input) => client.importHandoff(environmentId, input),
  completeImport: (threadId, queued) => client.completeHandoff(environmentId, threadId, queued),
  abortImport: (threadId) => client.abortHandoff(environmentId, threadId),
});

export const remoteMoveError = (error: RemoteTransportError) => {
  if (error.status === 409) {
    return new EnvironmentMoveError({
      reason: "conflict",
      detail:
        "Wait for or cancel active turns and workers on the remote machine before moving this thread.",
    });
  }

  const invalid = error.status !== undefined && error.status < 500 && error.status !== 408;

  return new EnvironmentMoveError({
    reason: invalid ? "invalid" : "unavailable",
    detail: error.message,
  });
};
