import type { Server } from "bun";

export const TOKEN = "hatch_app_secret-token-0123456789";
export const DEVICE_CODE = "device-code-secret-0123456789";
export const USER_CODE = "BCDF-GHJK";

type Answer = { readonly status: number; readonly body: unknown };
type Workspace = {
  readonly state: string;
  readonly setupStatus?: string;
  readonly blocked?: boolean;
};

export const HOST_KEY =
  "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAABAgMEBQYHCAkKCwwNDg8QERITFBUWFxgZGhscHR4f";

export const refused = (status: number, error: string): Answer => ({ status, body: { error } });

/** The parts of hatch's /api/v1 that Scuttle calls, answering as its OpenAPI document says. */
export const makeStubHatch = () => {
  const requests: Array<{
    readonly route: string;
    readonly authorization: string | null;
    readonly body: string;
  }> = [];
  let polls: Array<string> = ["authorization_pending", "approved"];
  let waits: Array<Workspace> = [{ state: "running", setupStatus: "ready" }];
  let next = "connect over SSH";
  let approvalOrigin: string | null = null;
  let hostKey = HOST_KEY;
  const overrides = new Map<string, Answer | (() => Response)>();

  const oauthError = (error: string): Answer => ({
    status: 400,
    body: { error, error_description: `about ${error} ${DEVICE_CODE}` },
  });

  const answer = (route: string, body: string): Answer => {
    const form = new URLSearchParams(body);
    switch (route) {
      case "POST /connect/device":
        if (form.get("client_id") !== "Scuttle") return oauthError("invalid_client");
        if (form.get("scope") !== "read workspaces ssh") return oauthError("invalid_scope");
        return {
          status: 200,
          body: {
            device_code: DEVICE_CODE,
            user_code: USER_CODE,
            verification_uri: `${approvalOrigin ?? origin()}/connect`,
            verification_uri_complete: `${approvalOrigin ?? origin()}/connect?code=${USER_CODE}`,
            expires_in: 600,
            interval: 5,
          },
        };
      case "POST /connect/token": {
        if (form.get("device_code") !== DEVICE_CODE) return oauthError("invalid_grant");
        const result = polls.length > 1 ? polls.shift() : polls[0];
        return result === "approved"
          ? {
              status: 200,
              body: {
                access_token: TOKEN,
                token_type: "Bearer",
                expires_in: 7_776_000,
                scope: "read workspaces ssh",
              },
            }
          : oauthError(result ?? "invalid_grant");
      }
      case "GET /account":
        return {
          status: 200,
          body: {
            user: "ada",
            options: {
              images: [],
              sizes: [{ name: "small", cpu: "2", memory: "4Gi", gpu: 0 }],
              defaultSize: "small",
              disk: "10Gi",
            },
            ssh: { host: "ssh.hatch.test", port: 2222, hostKey },
          },
        };
      case "POST /computers":
        return { status: 201, body: { computer: "x", expiresAt: "", hosts: [] } };
      case "DELETE /app":
        return { status: 200, body: { disconnected: "Scuttle" } };
      case "POST /workspaces":
        return { status: 201, body: { name: "api-work", state: "starting" } };
      case "GET /workspaces/api-work/wait": {
        const { blocked, ...workspace } = (waits.length > 1 ? waits.shift() : waits[0]) ?? {
          state: "starting",
        };
        const ready = workspace.state === "running" && workspace.setupStatus === "ready";
        return {
          status: 200,
          body: { workspace, ready, ...(blocked === undefined ? {} : { blocked }), next },
        };
      }
      default:
        return refused(404, "no such route");
    }
  };

  const server: Server<undefined> = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (request) => {
      const route = `${request.method} ${new URL(request.url).pathname.replace("/api/v1", "")}`;
      const authorization = request.headers.get("authorization");
      const body = await request.text();
      requests.push({ route, authorization, body });
      const override = overrides.get(route);
      if (typeof override === "function") return override();
      const signedIn = route.startsWith("POST /connect/") || authorization === `Bearer ${TOKEN}`;
      const result =
        override ?? (signedIn ? answer(route, body) : refused(401, "this app isn't connected"));

      return Response.json(result.body, { status: result.status });
    },
  });
  const origin = () => `http://127.0.0.1:${server.port}`;

  return {
    origin: origin(),
    requests,
    sent: (route: string) => requests.filter((request) => request.route === route),
    answerPolls: (...next: ReadonlyArray<string>) => {
      polls = [...next];
    },
    answerWaits: (...next: ReadonlyArray<Workspace>) => {
      waits = [...next];
    },
    sayNext: (text: string) => {
      next = text;
    },
    giveHostKey: (line: string) => {
      hostKey = line;
    },
    approveAt: (address: string) => {
      approvalOrigin = address;
    },
    override: (route: string, result: Answer | (() => Response) | null) => {
      if (result === null) overrides.delete(route);
      else overrides.set(route, result);
    },
    stop: () => server.stop(true),
  };
};
