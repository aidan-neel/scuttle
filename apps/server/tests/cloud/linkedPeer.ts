import type { LinkedEnvironment } from "@scuttle/contracts";
import { makeStubProxy } from "../../../cli/tests/connectStubProxy.ts";
import type { CloudHandler } from "./cloudHarness.ts";

/** Answers what the relay forwards to `environment` as a stub of the Scuttle server there. */
export const withLinkedPeer = (
  environment: LinkedEnvironment,
  handler: CloudHandler,
): CloudHandler => {
  const proxy = makeStubProxy();
  const prefix = `/v1/environments/${environment.id}/proxy`;

  return (call) => {
    const { pathname } = new URL(call.url);
    if (!pathname.startsWith(`${prefix}/`)) return handler(call);

    const request = new Request(call.url, { method: call.method, body: call.body });
    return proxy(request, call.method, pathname.slice(prefix.length), environment);
  };
};
