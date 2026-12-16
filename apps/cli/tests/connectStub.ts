import { randomBytes } from "node:crypto";
import {
  EnvironmentId,
  EnvironmentList,
  HeartbeatRequest,
  HeartbeatResponse,
  type LinkedEnvironment,
  MachineInfo,
  normalizePairingCode,
  PAIRING_CODE_ALPHABET,
  PairApproveRequest,
  PairApproveResponse,
  PairingCode,
  PairPollRequest,
  PairPollResponse,
  PairStartResponse,
  strictParseOptions,
} from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { makeStubAccounts } from "./connectStubAccounts.ts";
import { bearerToken, decodeBody, jsonError, randomHex } from "./connectStubHttp.ts";
import { makeStubProjects } from "./connectStubProjects.ts";
import { makeStubProxy } from "./connectStubProxy.ts";

interface StoredEnvironment {
  readonly ownerId: string;
  readonly machineToken: string;
  environment: LinkedEnvironment;
}

type PairingState =
  | { readonly status: "pending" }
  | {
      readonly status: "approved";
      readonly environmentId: EnvironmentId;
      readonly environmentName: string;
      readonly machineToken: string;
      readonly accountLogin: string;
    }
  | { readonly status: "consumed" };

interface PairingRecord {
  readonly code: PairingCode;
  readonly pollSecret: string;
  readonly machine: MachineInfo;
  state: PairingState;
}

interface CallOptions {
  readonly method?: string;
  readonly body?: unknown;
  readonly token?: string;
}

export interface ConnectStub {
  readonly url: string;
  readonly signIn: (login: string) => { readonly sessionToken: string };
  readonly call: (path: string, options?: CallOptions) => Promise<Response>;
  readonly json: <A>(
    schema: Schema.Decoder<A>,
    path: string,
    options?: CallOptions,
  ) => Promise<{ readonly status: number; readonly body: A }>;
  readonly stop: () => Promise<void>;
}

const encodePairStart = Schema.encodeSync(PairStartResponse);
const encodePairApprove = Schema.encodeSync(PairApproveResponse);
const encodePairPoll = Schema.encodeSync(PairPollResponse);
const encodeHeartbeat = Schema.encodeSync(HeartbeatResponse);
const encodeEnvironmentList = Schema.encodeSync(EnvironmentList);

const makePairingCode = (): PairingCode => {
  const bytes = randomBytes(8);
  const chars = [...bytes].map(
    (byte) => PAIRING_CODE_ALPHABET[byte % PAIRING_CODE_ALPHABET.length] ?? "2",
  );

  return PairingCode.make(`${chars.slice(0, 4).join("")}-${chars.slice(4, 8).join("")}`);
};

export const startConnectStub = (): ConnectStub => {
  const accounts = makeStubAccounts();
  const projectRoute = makeStubProjects();
  const proxyRoute = makeStubProxy();
  const pairingsByCode = new Map<string, PairingRecord>();
  const pairingsBySecret = new Map<string, PairingRecord>();
  const environments = new Map<string, StoredEnvironment>();
  let nextEnv = 1;

  const sessionUser = (request: Request) => accounts.userForToken(bearerToken(request));

  const handlePairStart = async (request: Request, origin: string) => {
    const machine = await decodeBody(request, MachineInfo);
    if (machine === null) return jsonError("Invalid machine info.", 400);

    const code = makePairingCode();
    const pollSecret = `poll_${randomHex(16)}`;
    const record: PairingRecord = {
      code,
      pollSecret,
      machine,
      state: { status: "pending" },
    };
    pairingsByCode.set(code, record);
    pairingsBySecret.set(pollSecret, record);

    return Response.json(
      encodePairStart({
        code,
        pollSecret,
        approveUrl: `${origin}/pair?code=${code}`,
        expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
        intervalSeconds: 1,
      }),
    );
  };

  const handlePairApprove = async (request: Request) => {
    const user = sessionUser(request);
    if (user === null) return jsonError("Sign in required.", 401);

    const body = await decodeBody(request, PairApproveRequest);
    const code = body === null ? null : normalizePairingCode(body.code);
    if (body === null || code === null) return jsonError("Invalid pairing code.", 400);

    const record = pairingsByCode.get(code);
    if (record === undefined || record.state.status !== "pending") {
      return jsonError("Pairing code is unknown or expired.", 404);
    }

    const id = EnvironmentId.make(`env_${nextEnv++}`);
    const name = body.name ?? record.machine.name;
    const machineToken = `scm_${randomHex(24)}`;
    const now = new Date().toISOString();
    const environment: LinkedEnvironment = {
      id,
      name,
      hostname: record.machine.hostname,
      os: record.machine.os,
      arch: record.machine.arch,
      scuttleVersion: record.machine.scuttleVersion,
      status: "offline",
      localServer: "unknown",
      lastSeenAt: null,
      createdAt: now,
    };

    environments.set(id, { ownerId: user.id, machineToken, environment });
    record.state = {
      status: "approved",
      environmentId: id,
      environmentName: name,
      machineToken,
      accountLogin: user.login,
    };

    return Response.json(encodePairApprove({ environment }));
  };

  const handlePairPoll = async (request: Request) => {
    const body = await decodeBody(request, PairPollRequest);
    if (body === null) return jsonError("Invalid poll secret.", 400);

    const record = pairingsBySecret.get(body.pollSecret);
    if (record === undefined || record.state.status === "consumed") {
      return Response.json(encodePairPoll({ status: "expired" }));
    }
    if (record.state.status === "pending") {
      return Response.json(encodePairPoll({ status: "pending", intervalSeconds: 1 }));
    }

    const approved = record.state;
    record.state = { status: "consumed" };

    return Response.json(encodePairPoll(approved));
  };

  const handleHeartbeat = async (request: Request, envId: string) => {
    const token = bearerToken(request);
    const stored = environments.get(envId);
    if (stored === undefined || token !== stored.machineToken) {
      return jsonError("Invalid machine token.", 401);
    }

    const body = await decodeBody(request, HeartbeatRequest);
    if (body === null) return jsonError("Invalid heartbeat.", 400);

    stored.environment = {
      ...stored.environment,
      scuttleVersion: body.scuttleVersion ?? stored.environment.scuttleVersion,
      localServer: body.localServer ?? stored.environment.localServer,
      status: "online",
      lastSeenAt: new Date().toISOString(),
    };

    return Response.json(
      encodeHeartbeat({
        environmentId: stored.environment.id,
        status: "online",
        nextHeartbeatSeconds: 30,
      }),
    );
  };

  const handleDeleteEnvironment = (request: Request, envId: string) => {
    const token = bearerToken(request);
    const stored = environments.get(envId);
    const user = accounts.userForToken(token);
    const allowed =
      stored !== undefined &&
      ((user !== null && stored.ownerId === user.id) || token === stored.machineToken);
    if (!allowed) return jsonError("Unauthorized.", 401);

    environments.delete(envId);

    return new Response(null, { status: 204 });
  };

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (request) => {
      const { origin, pathname } = new URL(request.url);
      const method = request.method.toUpperCase();
      const accountRoute = accounts.route(method, pathname);
      if (accountRoute !== undefined) return accountRoute(request);

      if (method === "POST" && pathname === "/v1/environments/pair/start") {
        return handlePairStart(request, origin);
      }
      if (method === "POST" && pathname === "/v1/environments/pair/approve") {
        return handlePairApprove(request);
      }
      if (method === "POST" && pathname === "/v1/environments/pair/poll") {
        return handlePairPoll(request);
      }
      if (method === "GET" && pathname === "/v1/environments") {
        const user = sessionUser(request);
        if (user === null) return jsonError("Sign in required.", 401);

        const list = [...environments.values()]
          .filter((entry) => entry.ownerId === user.id)
          .map((entry) => entry.environment);

        return Response.json(encodeEnvironmentList({ environments: list }));
      }

      if (pathname.startsWith("/v1/projects")) {
        const user = sessionUser(request);
        if (user === null) return jsonError("Sign in required.", 401);
        const handled = await projectRoute(request, method, pathname, user.id);
        if (handled !== undefined) return handled;
      }

      const heartbeatMatch = /^\/v1\/environments\/([^/]+)\/heartbeat$/.exec(pathname);
      if (method === "POST" && heartbeatMatch?.[1] !== undefined) {
        return handleHeartbeat(request, decodeURIComponent(heartbeatMatch[1]));
      }

      const proxyMatch = /^\/v1\/environments\/([^/]+)\/proxy(\/.*)$/.exec(pathname);
      if (proxyMatch?.[1] !== undefined && proxyMatch[2] !== undefined) {
        const user = sessionUser(request);
        const stored = environments.get(decodeURIComponent(proxyMatch[1]));
        if (user === null || stored === undefined || stored.ownerId !== user.id) {
          return jsonError("Unauthorized.", 401);
        }
        if (stored.environment.status !== "online") {
          return jsonError("Environment is offline.", 503);
        }

        return proxyRoute(request, method, proxyMatch[2], stored.environment);
      }

      const envMatch = /^\/v1\/environments\/([^/]+)$/.exec(pathname);
      if (method === "DELETE" && envMatch?.[1] !== undefined) {
        return handleDeleteEnvironment(request, decodeURIComponent(envMatch[1]));
      }

      return jsonError(`Unhandled ${method} ${pathname}`, 404);
    },
  });

  const url = `http://127.0.0.1:${server.port}`;

  const call = (path: string, options: CallOptions = {}) => {
    const headers: Record<string, string> = {};
    if (options.token !== undefined) headers.Authorization = `Bearer ${options.token}`;
    if (options.body !== undefined) headers["Content-Type"] = "application/json";

    return fetch(`${url}${path}`, {
      method: options.method ?? (options.body === undefined ? "GET" : "POST"),
      headers,
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
  };

  const json = async <A>(schema: Schema.Decoder<A>, path: string, options?: CallOptions) => {
    const response = await call(path, options);
    const raw: unknown = await response.json();

    return {
      status: response.status,
      body: Schema.decodeUnknownSync(schema)(raw, strictParseOptions),
    };
  };

  return {
    url,
    signIn: accounts.signIn,
    call,
    json,
    stop: async () => {
      await server.stop(true);
    },
  };
};
