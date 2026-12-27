import {
  type EnvironmentId,
  SshConfigHostList,
  SshEnvironment,
  type SshEnvironmentInput,
  SshEnvironmentList,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { lazyDecode, postJson, putJson, requestJsonSync, requestVoid } from "./httpHelpers.ts";

const decodeList = lazyDecode(SshEnvironmentList);
const decodeConfigHosts = lazyDecode(SshConfigHostList);
const decodeEnvironment = lazyDecode(SshEnvironment);

const ROOT = "/api/ssh-environments";
const environmentPath = (id: EnvironmentId) => `${ROOT}/${encodeURIComponent(id)}`;

export interface ScuttleSshEnvironmentApi {
  readonly list: () => Promise<SshEnvironmentList>;
  /** Hosts in the server's ssh config that aren't added yet. */
  readonly configHosts: () => Promise<SshConfigHostList>;
  /** Checks the host over ssh before saving it, so this can take as long as a login does. */
  readonly add: (input: SshEnvironmentInput) => Promise<SshEnvironment>;
  readonly update: (id: EnvironmentId, input: SshEnvironmentInput) => Promise<SshEnvironment>;
  readonly reconnect: (id: EnvironmentId) => Promise<SshEnvironment>;
  readonly remove: (id: EnvironmentId) => Promise<void>;
}

export const createScuttleSshEnvironmentApi = (baseUrl?: string): ScuttleSshEnvironmentApi => {
  const json = <A>(path: string, init: RequestInit | undefined, decode: (input: unknown) => A) =>
    Effect.runPromise(requestJsonSync(baseUrl, path, init, decode));

  return {
    list: () => json(ROOT, undefined, decodeList),
    configHosts: () => json(`${ROOT}/config-hosts`, undefined, decodeConfigHosts),
    add: (input) => json(ROOT, postJson(input), decodeEnvironment),
    update: (id, input) => json(environmentPath(id), putJson(input), decodeEnvironment),
    reconnect: (id) => json(`${environmentPath(id)}/reconnect`, postJson(), decodeEnvironment),
    remove: (id) =>
      Effect.runPromise(requestVoid(baseUrl, environmentPath(id), { method: "DELETE" })),
  };
};
