import type { EnvironmentId } from "@scuttle/contracts";
import type { RemoteTransportError } from "./EnvironmentTransport.ts";
import type { RemoteEnvironmentClient } from "./RemoteEnvironmentClient.ts";
import { EnvironmentMoveError, type ThreadHost } from "./threadHost.ts";

export const remoteThreadHost = (
  client: RemoteEnvironmentClient["Service"],
  environmentId: EnvironmentId,
): ThreadHost<RemoteTransportError> => ({
  exportThread: (threadId, input) => client.exportHandoff(environmentId, threadId, input),
  releaseThread: (threadId, input) => client.releaseHandoff(environmentId, threadId, input),
  importThread: (input) => client.importHandoff(environmentId, input),
  completeImport: (threadId, input) => client.completeHandoff(environmentId, threadId, input),
  abortImport: (threadId, input) => client.abortHandoff(environmentId, threadId, input),
});

/**
 * The other machine itself said this step can't happen. Any other failure, such as a relay's 404,
 * leaves open whether an earlier try went through, so the step is tried again.
 */
export const isRefusal = (error: RemoteTransportError) =>
  error.status === 409 || error.status === 410;

const TRANSPORT_PREFIX = /^Remote request failed with HTTP \d+: /;

export const remoteMoveError = (error: RemoteTransportError) => {
  const detail = error.message.replace(TRANSPORT_PREFIX, "");
  if (isRefusal(error)) return new EnvironmentMoveError({ reason: "conflict", detail });

  const invalid = error.status !== undefined && error.status < 500 && error.status !== 408;
  return new EnvironmentMoveError({ reason: invalid ? "invalid" : "unavailable", detail });
};
