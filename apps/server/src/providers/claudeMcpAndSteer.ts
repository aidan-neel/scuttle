import { RUNTIME_POLICY } from "./runtimePolicy.ts";
import { orderedServers, orderedEntries } from "./mcpOrder.ts";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { ExternalMcpServer } from "@scuttle/contracts";
import { runCliProbe } from "./adapterSupport.ts";
import type { ResolvedProviderRuntime } from "./shadowHomes.ts";
import {
  filterImageAttachments,
  type HarnessTurnInput,
  MAX_IMAGE_ATTACHMENT_BYTES,
  type ResolvedAttachment,
  SCUTTLE_MCP_TOOL_TIMEOUT_SEC,
  toBase64,
} from "./types.ts";

interface ClaudeMcpConfigFile {
  readonly filePath: string;
  readonly cleanup: () => void;
}

export const buildClaudeMcpConfigArg = (
  mcpServer: HarnessTurnInput["mcpServer"],
  externalMcpServers?: ReadonlyArray<ExternalMcpServer>,
): string | null => {
  const mcpServers: Record<string, Record<string, unknown>> = {};
  if (mcpServer) {
    mcpServers.scuttle = {
      type: "http",
      url: mcpServer.url,
      headers: { Authorization: mcpServer.authorizationHeader },
      timeout: SCUTTLE_MCP_TOOL_TIMEOUT_SEC * 1_000,
    };
  }
  for (const srv of orderedServers(externalMcpServers)) {
    if (!srv.enabled || srv.name.toLowerCase() === "scuttle") continue;
    if (srv.transport === "http" && srv.url) {
      mcpServers[srv.name] = {
        type: "http",
        url: srv.url,
        ...(Object.keys(srv.headers).length > 0
          ? { headers: Object.fromEntries(orderedEntries(srv.headers)) }
          : {}),
      };
    } else if (srv.transport === "stdio" && srv.command) {
      mcpServers[srv.name] = {
        command: srv.command,
        args: [...srv.args],
        ...(Object.keys(srv.env).length > 0
          ? { env: Object.fromEntries(orderedEntries(srv.env)) }
          : {}),
      };
    }
  }
  return Object.keys(mcpServers).length > 0 ? JSON.stringify({ mcpServers }) : null;
};

export const writeClaudeMcpConfigFile = (
  mcpServer: HarnessTurnInput["mcpServer"],
  externalMcpServers?: ReadonlyArray<ExternalMcpServer>,
): ClaudeMcpConfigFile | null => {
  const json = buildClaudeMcpConfigArg(mcpServer, externalMcpServers);
  if (json === null) return null;
  const filePath = NodePath.join(NodeOS.tmpdir(), `scuttle-mcp-${crypto.randomUUID()}.json`);
  NodeFS.writeFileSync(filePath, json, { encoding: "utf8", mode: 0o600 });
  return {
    filePath,
    cleanup: () => {
      try {
        NodeFS.unlinkSync(filePath);
      } catch {
        // Ignore already-deleted temp file.
      }
    },
  };
};

export const claudeMcpCliArgs = (
  mcpConfigFile: { readonly filePath: string } | null,
  threadRole: HarnessTurnInput["threadRole"],
  launchArgs: ReadonlyArray<string>,
): string[] => {
  if (mcpConfigFile === null) return [];
  const args = ["--mcp-config", mcpConfigFile.filePath];
  if (threadRole === "worker" && !launchArgs.includes("--strict-mcp-config")) {
    args.push("--strict-mcp-config");
  }
  return args;
};

export const buildClaudeUserContent = (
  prompt: string,
  resolvedAttachments: ReadonlyArray<ResolvedAttachment> | undefined,
): string | ReadonlyArray<Record<string, unknown>> => {
  const imageAttachments = filterImageAttachments(resolvedAttachments);
  const totalImageBytes = imageAttachments.reduce((sum, att) => sum + att.bytes.byteLength, 0);
  if (totalImageBytes > MAX_IMAGE_ATTACHMENT_BYTES) {
    throw new Error("Total image attachments exceed the 20 MB limit.");
  }
  if (imageAttachments.length === 0) return prompt;
  return [
    ...imageAttachments.map((att) => ({
      type: "image" as const,
      source: {
        type: "base64" as const,
        media_type: att.mimeType,
        data: toBase64(att.bytes),
      },
    })),
    { type: "text" as const, text: prompt },
  ];
};

const CLAUDE_KEYCHAIN_SERVICE = "Claude Code-credentials";

// Without `-w` or `-g` this only tests that the item exists, so it never reads the token or prompts.
const hasKeychainItem = async (service: string, env: Record<string, string>) => {
  const args = ["find-generic-password", "-s", service];
  const result = await runCliProbe("/usr/bin/security", args, env, 2_000);

  return result.ok;
};

export const hasClaudeAuthHints = async (
  runtime: ResolvedProviderRuntime,
  deps: {
    readonly platform?: NodeJS.Platform;
    readonly userHome?: string;
    readonly hasKeychainItem?: typeof hasKeychainItem;
  } = {},
): Promise<boolean> => {
  if (runtime.env.ANTHROPIC_API_KEY || runtime.env.ANTHROPIC_AUTH_TOKEN) return true;

  const configuredDir = runtime.env.CLAUDE_CONFIG_DIR?.trim();
  const userHome = deps.userHome ?? NodeOS.homedir();
  const candidates = configuredDir
    ? [
        NodePath.join(configuredDir, ".credentials.json"),
        NodePath.join(configuredDir, ".claude.json"),
      ]
    : [
        NodePath.join(userHome, ".claude", ".credentials.json"),
        NodePath.join(userHome, ".claude.json"),
      ];
  if (candidates.some((file) => NodeFS.existsSync(file))) return true;

  // The Keychain item belongs to the default config folder, so it says nothing about another one.
  if (configuredDir || (deps.platform ?? process.platform) !== "darwin") return false;

  return (deps.hasKeychainItem ?? hasKeychainItem)(CLAUDE_KEYCHAIN_SERVICE, runtime.env);
};

const claudePermissionMode = (input: HarnessTurnInput): string =>
  input.interactionMode === "plan"
    ? "plan"
    : RUNTIME_POLICY[input.runtimeMode].claude.permissionMode;

export const buildClaudeArgs = (input: HarnessTurnInput): string[] => {
  const args = [
    "--print",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--verbose",
    "--include-partial-messages",
    "--replay-user-messages",
    "--permission-mode",
    claudePermissionMode(input),
    "--permission-prompt-tool",
    "stdio",
  ];
  if (RUNTIME_POLICY[input.runtimeMode].claude.skipPermissionsFlag)
    args.push("--allow-dangerously-skip-permissions");
  if (input.model.trim().length > 0 && input.model !== "default") {
    args.push("--model", input.model);
  }
  if (input.effort) args.push("--effort", input.effort);
  if (input.providerSessionId) args.push("--resume", input.providerSessionId);
  return args;
};
