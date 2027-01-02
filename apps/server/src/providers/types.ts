import type {
  ActivityKind,
  ActivityStatus,
  ApprovalOption,
  EffortLevel,
  ExternalMcpServer,
  InteractionMode,
  ProviderConfig,
  ProviderKind,
  ProviderSnapshot,
  RuntimeMode,
  TurnUsage,
  UserInputAnswers,
  UserInputQuestion,
} from "@scuttle/contracts";
import type * as Effect from "effect/Effect";
import type { ThreadHistoryRole } from "../services/threadHistoryFilters.ts";
import type { OnProviderStarted } from "./providerTree.ts";
import type { ApprovalRequestKind } from "./runtimePolicy.ts";

// A worker's scuttle_ask_parent and scuttle_ask_user calls block on an answer, so they outlast the CLIs' ~60s default.
export const SCUTTLE_MCP_TOOL_TIMEOUT_SEC = 3_900;

export interface ResolvedAttachment {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly path: string;
  readonly bytes: Uint8Array;
}

export const MAX_IMAGE_ATTACHMENT_BYTES = 20 * 1024 * 1024;

const SUPPORTED_IMAGE_MIME_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

export const filterImageAttachments = (
  resolved: ReadonlyArray<ResolvedAttachment> | undefined,
): ReadonlyArray<ResolvedAttachment> =>
  (resolved ?? []).filter(
    (att) => SUPPORTED_IMAGE_MIME_TYPES.has(att.mimeType) && att.bytes.byteLength > 0,
  );

export const toBase64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64");

export const buildAcpPromptBlocks = (
  prompt: string,
  images: ReadonlyArray<ResolvedAttachment>,
  supportsImages: boolean,
): ReadonlyArray<Record<string, unknown>> => {
  if (images.length === 0) return [{ type: "text", text: prompt }];
  if (supportsImages) {
    return [
      ...images.map((att) => ({
        type: "image",
        data: toBase64(att.bytes),
        mimeType: att.mimeType,
      })),
      { type: "text", text: prompt },
    ];
  }
  const paths = images.map((att) => `Attached image saved at: ${att.path}`).join("\n");
  return [{ type: "text", text: `${prompt}\n\n${paths}` }];
};

export type HarnessEvent =
  | { readonly kind: "session"; readonly providerSessionId: string; readonly fresh?: boolean }
  | { readonly kind: "thinking.delta"; readonly text: string }
  | { readonly kind: "assistant.delta"; readonly text: string }
  | {
      readonly kind: "assistant.replace";
      readonly text: string;
      /** `harness` marks a reply the CLI wrote itself, such as an API error, not the model. */
      readonly author: "model" | "harness";
    }
  | {
      readonly kind: "activity.started";
      readonly key: string;
      readonly activityKind: ActivityKind;
      readonly label: string;
      readonly activeLabel: string;
      readonly detail?: string;
    }
  | {
      readonly kind: "activity.updated";
      readonly key: string;
      readonly status: ActivityStatus;
      readonly label?: string;
      readonly activeLabel?: string;
      readonly detail?: string;
      readonly durationMs?: number;
      readonly resultChars?: number;
    }
  | {
      readonly kind: "activity.output";
      readonly key: string;
      readonly text: string;
      readonly mode: "append" | "replace";
    }
  | {
      readonly kind: "approval.requested";
      readonly requestId: string;
      readonly approvalKind: "permission" | "question";
      readonly title: string;
      readonly description?: string;
      readonly command?: string;
      readonly requestKind?: ApprovalRequestKind;
      readonly tool?: string;
      readonly paths?: ReadonlyArray<string>;
      readonly options: ReadonlyArray<ApprovalOption>;
      readonly questions?: ReadonlyArray<UserInputQuestion>;
      readonly resolve: (decision: ApprovalDecision) => void;
    }
  | {
      readonly kind: "usage";
      readonly usage: TurnUsage;
      readonly turnTotals?: TurnUsage;
    };

export interface ApprovalDecision {
  readonly optionId: string;
  readonly customText?: string | undefined;
  readonly answers?: UserInputAnswers | undefined;
  readonly dismissed?: boolean | undefined;
}

export interface HarnessTurnInput {
  readonly config: ProviderConfig;
  readonly cwd: string;
  readonly prompt: string;
  readonly freshSessionPrompt?: string | undefined;
  readonly systemPromptAppend?: string | undefined;
  readonly model: string;
  readonly effort?: EffortLevel | undefined;
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: InteractionMode;
  readonly providerSessionId?: string | undefined;
  readonly compactAtTokens?: number | undefined;
  readonly contextWindowTokens?: number | undefined;
  readonly threadRole?: ThreadHistoryRole | undefined;
  readonly resolvedAttachments?: ReadonlyArray<ResolvedAttachment> | undefined;
  readonly extraEnv?: Readonly<Record<string, string>> | undefined;
  readonly dataDir?: string | undefined;
  readonly mcpServer?:
    | {
        readonly url: string;
        readonly authorizationHeader: string;
        readonly threadId: string;
        readonly offersQuestionTool: boolean;
        readonly revoke?: () => void;
      }
    | undefined;
  readonly externalMcpServers?: ReadonlyArray<ExternalMcpServer> | undefined;
  readonly onProviderStarted?: OnProviderStarted | undefined;
  readonly onPromptReceived?: () => void;
  readonly onSteerReady?: (send: ((prompt: string) => Promise<boolean>) | undefined) => void;
  readonly captain?: boolean;
  readonly signal: AbortSignal;
  readonly emit: (event: HarnessEvent) => void;
}

export interface ModelCost {
  readonly model: string;
  readonly costUsd: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens?: number;
  readonly cacheCreationTokens: number;
}

export interface HarnessTurnResult {
  readonly finalText?: string;
  readonly providerSessionId?: string;
  readonly interrupted?: boolean;
  readonly costUsd?: number;
  readonly sessionCostUsd?: number;
  readonly sessionModelCosts?: ReadonlyArray<ModelCost>;
  readonly usage?: TurnUsage;
  readonly turnTotals?: TurnUsage;
  readonly firstTokenMs?: number;
}

export interface HarnessAdapter {
  readonly kind: ProviderKind;
  readonly probe: (config: ProviderConfig) => Effect.Effect<ProviderSnapshot>;
  readonly runTurn: (input: HarnessTurnInput) => Promise<HarnessTurnResult>;
}
