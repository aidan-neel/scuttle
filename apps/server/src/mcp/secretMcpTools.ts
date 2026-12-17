import { SecretDelivery, VaultName, VAULT_NAME_PATTERN } from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  MAX_SECRET_REQUEST_TIMEOUT_MS,
  type SecretRequestOutcome,
  type SecretRequestService,
} from "../services/secrets/SecretRequestService.ts";
import type { McpSessionContext } from "./McpSessionRegistry.ts";
import type { McpToolDefinition } from "./mcpToolDefs.ts";

const HttpUrl = Schema.String.check(
  Schema.isMaxLength(2_000),
  Schema.isPattern(/^https?:\/\/\S+$/),
);

const RequestSecretArgs = Schema.Struct({
  label: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120)),
  suggestedKey: Schema.optionalKey(VaultName),
  reason: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(500)),
  placeholder: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(120))),
  url: Schema.optionalKey(HttpUrl),
  delivery: Schema.optionalKey(SecretDelivery),
  timeoutMs: Schema.optionalKey(
    Schema.Number.check(
      Schema.isInt(),
      Schema.isGreaterThanOrEqualTo(1_000),
      Schema.isLessThanOrEqualTo(MAX_SECRET_REQUEST_TIMEOUT_MS),
    ),
  ),
});

export const SECRET_MCP_TOOLS: ReadonlyArray<McpToolDefinition> = [
  {
    name: "scuttle_request_secret",
    title: "Request Secret",
    description:
      "Ask the user for one secret (API key, token, PIN, password, sudo password) in a private masked card, and wait for the answer. The value never enters chat, tool output, or logs. Default delivery 'secretRef' returns a one-use `secretRef` that Scuttle tools accept in place of a value (for example env or header values in scuttle_mcp_server_update as { \"secretRef\": \"...\" }). Delivery 'file' returns the path of an owner-only (0600) file for a shell command: read it only inside the command, e.g. `tool --token \"$(cat <file>)\"`, or `sudo -S -p '' <cmd> < <file>`, then `rm` it. Never print, echo, or cat the file to output. Ask for one value per call; returns status 'declined' or 'expired' when the user cancels or does not answer in time.",
    inputSchema: {
      type: "object",
      properties: {
        label: { type: "string", minLength: 1, maxLength: 120, description: "Input label." },
        suggestedKey: {
          type: "string",
          pattern: VAULT_NAME_PATTERN.source,
          description:
            "Optional vault name, e.g. GITHUB_TOKEN. Only the user can choose to save or reuse a secret.",
        },
        reason: {
          type: "string",
          minLength: 1,
          maxLength: 500,
          description: "Why you need it and what you will do with it.",
        },
        placeholder: { type: "string", maxLength: 120 },
        url: {
          type: "string",
          description: "Optional http(s) page where the user can create or copy the value.",
        },
        delivery: { type: "string", enum: ["secretRef", "file"], default: "secretRef" },
        timeoutMs: {
          type: "integer",
          minimum: 1_000,
          maximum: MAX_SECRET_REQUEST_TIMEOUT_MS,
          default: 600_000,
        },
      },
      required: ["label", "reason"],
    },
  },
];

export const SECRET_MCP_TOOL_NAMES = SECRET_MCP_TOOLS.map((tool) => tool.name);

const describeOutcome = (outcome: SecretRequestOutcome) => {
  if (outcome.status === "declined") {
    return { ...outcome, note: "The user declined. Do not ask again unless they offer." };
  }
  if (outcome.status === "expired") {
    return { ...outcome, note: "No answer arrived before the request expired." };
  }
  if (outcome.delivery === "file") {
    return {
      ...outcome,
      note: "Owner-only file. Read it only inside a command, never print it, and rm it when done.",
    };
  }

  return { ...outcome, note: "One-use reference. Pass it as { secretRef } to a Scuttle tool." };
};

export const dispatchSecretMcpTool = async (
  name: string,
  args: Record<string, unknown>,
  session: McpSessionContext,
  deps: {
    readonly secrets: SecretRequestService["Service"];
    readonly runningTurnId: (threadId: string) => string | undefined;
  },
): Promise<unknown> => {
  if (name !== "scuttle_request_secret") throw new Error(`Unknown secret MCP tool: ${name}`);

  const input = Schema.decodeUnknownSync(RequestSecretArgs)(args);
  const outcome = await Effect.runPromise(
    deps.secrets.request({
      ...input,
      threadId: ThreadId.make(session.threadId),
      projectId: session.projectId,
      turnId: deps.runningTurnId(session.threadId),
      delivery: input.delivery ?? "secretRef",
    }),
  );

  return describeOutcome(outcome);
};
