import { HealthStatus } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { startTunnel } from "../../server/src/cloud/ConnectTunnel.ts";
import type { Creds } from "./creds.ts";
import type { CliDeps } from "./deps.ts";

const decodeHealth = Schema.decodeUnknownOption(Schema.fromJsonString(HealthStatus));

export const cliTunnel = (deps: CliDeps, creds: Creds, localUrl: string) => {
  let stop: (() => void) | null = null;

  const close = () => {
    stop?.();
    stop = null;
  };

  const probe = (body: string) => {
    const health = decodeHealth(body);
    if (health._tag === "None" || health.value.service !== "scuttle-server") {
      close();
      return;
    }
    const linked = health.value.linkedEnvironment;
    if (linked && linked.id !== creds.environmentId) return close();
    if (!stop && !linked) stop = startTunnel(creds, localUrl, deps.random);
  };

  return { probe, close };
};
