import * as Effect from "effect/Effect";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as HtmlPreviewService from "../services/browser/htmlPreview.ts";
import * as ExternalMcpService from "../services/ExternalMcpService.ts";
import * as GitForgeService from "../services/GitForgeService.ts";
import * as PrWatchService from "../services/PrWatchService.ts";
import * as ScheduledTaskService from "../services/ScheduledTaskService.ts";
import * as SecretRequestService from "../services/secrets/SecretRequestService.ts";
import { makeAntigravityGuard } from "./antigravityGuard.ts";
import { dispatchExternalMcpMcpTool, EXTERNAL_MCP_MCP_TOOL_NAMES } from "./externalMcpMcpTools.ts";
import { dispatchHtmlPreviewMcpTool, HTML_PREVIEW_MCP_TOOL_NAMES } from "./htmlPreviewMcpTools.ts";
import { type McpExtension, readRunningTurn } from "./mcpExtensions.ts";
import { dispatchPrWatchMcpTool, PR_WATCH_MCP_TOOLS } from "./prWatchMcpTools.ts";
import { dispatchPullRequestMcpTool, PULL_REQUEST_MCP_TOOL_NAMES } from "./pullRequestMcpTools.ts";
import { dispatchScheduleMcpTool, SCHEDULE_MCP_TOOL_NAMES } from "./scheduleMcpTools.ts";
import { dispatchSecretMcpTool, SECRET_MCP_TOOL_NAMES } from "./secretMcpTools.ts";

export const buildAutomationMcpExtensions = Effect.gen(function* () {
  const [{ db }, prWatchSvc, gitForge, scheduleSvc, secrets, externalMcp, htmlPreviews] =
    yield* Effect.all([
      Sqlite.SqliteDatabase,
      PrWatchService.PrWatchService,
      GitForgeService.GitForgeService,
      ScheduledTaskService.ScheduledTaskService,
      SecretRequestService.SecretRequestService,
      ExternalMcpService.ExternalMcpService,
      HtmlPreviewService.HtmlPreviewService,
    ]);

  const extensions: ReadonlyArray<McpExtension> = [
    [
      PR_WATCH_MCP_TOOLS.map((tool) => tool.name),
      (name, args, session) =>
        dispatchPrWatchMcpTool(name, args, session, prWatchSvc, makeAntigravityGuard(db, session)),
    ],
    [
      PULL_REQUEST_MCP_TOOL_NAMES,
      (name, args, session) =>
        dispatchPullRequestMcpTool(name, args, session, { prs: prWatchSvc, forge: gitForge }),
    ],
    [
      SCHEDULE_MCP_TOOL_NAMES,
      (name, args, session) =>
        dispatchScheduleMcpTool(
          name,
          args,
          session,
          scheduleSvc,
          makeAntigravityGuard(db, session),
        ),
    ],
    [
      SECRET_MCP_TOOL_NAMES,
      (name, args, session) =>
        dispatchSecretMcpTool(name, args, session, {
          secrets,
          runningTurnId: (threadId) => readRunningTurn(db, threadId)?.id,
        }),
    ],
    [
      EXTERNAL_MCP_MCP_TOOL_NAMES,
      (name, args, session) =>
        dispatchExternalMcpMcpTool(name, args, session, {
          servers: externalMcp,
          consumeSecret: (ref, projectId) => Effect.runPromise(secrets.consume({ ref, projectId })),
        }),
    ],
    [
      HTML_PREVIEW_MCP_TOOL_NAMES,
      (name, args) => dispatchHtmlPreviewMcpTool(name, args, htmlPreviews),
    ],
  ];

  return extensions;
});
