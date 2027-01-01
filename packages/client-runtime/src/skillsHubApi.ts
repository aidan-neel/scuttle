import {
  type SaveSkillFileInput,
  ScuttleSkillDetail,
  SkillEditorSession,
  SkillsHubBundle,
  SkillsHubStatus,
  SkillsHubSyncResult,
  SkillsInvocationReport,
  type SyncSkillsHubInput,
  type UpdateSkillsHubConfigInput,
  type UpdateStandardsSyncInput,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { lazyDecode, postJson, putJson, requestJsonSync } from "./httpHelpers.ts";

const RawSkillFileResponse = Schema.Struct({
  content: Schema.String,
  file: Schema.String,
});

const decodeStatus = lazyDecode(SkillsHubStatus);
const decodeBundle = lazyDecode(SkillsHubBundle);
const decodeSyncResult = lazyDecode(SkillsHubSyncResult);
const decodeSkillDetail = lazyDecode(ScuttleSkillDetail);
const decodeEditorSession = lazyDecode(SkillEditorSession);
const decodeInvocations = lazyDecode(SkillsInvocationReport);
const decodeRawFile = lazyDecode(RawSkillFileResponse);

export interface ScuttleSkillsHubApi {
  readonly getStatus: () => Promise<SkillsHubStatus>;
  readonly getBundle: () => Promise<SkillsHubBundle>;
  readonly updateConfig: (input: UpdateSkillsHubConfigInput) => Promise<SkillsHubStatus>;
  readonly sync: (input?: SyncSkillsHubInput) => Promise<SkillsHubSyncResult>;
  readonly syncHarnesses: () => Promise<SkillsHubStatus>;
  /** Turning it on writes the files right away. Turning it off removes only Scuttle's own blocks. */
  readonly updateStandardsSync: (input: UpdateStandardsSyncInput) => Promise<SkillsHubStatus>;
  readonly saveSkillFile: (id: string, input: SaveSkillFileInput) => Promise<ScuttleSkillDetail>;
  readonly deleteSkill: (id: string) => Promise<SkillsHubStatus>;
  readonly getRawSkillFile: (
    id: string,
    file?: string,
  ) => Promise<{ readonly content: string; readonly file: string }>;
  readonly ensureEditorSession: () => Promise<SkillEditorSession>;
  readonly getInvocations: () => Promise<SkillsInvocationReport>;
}

export const createScuttleSkillsHubApi = (baseUrl?: string): ScuttleSkillsHubApi => ({
  getStatus: () =>
    Effect.runPromise(requestJsonSync(baseUrl, "/api/skills-hub/status", undefined, decodeStatus)),
  getBundle: () =>
    Effect.runPromise(requestJsonSync(baseUrl, "/api/skills-hub/bundle", undefined, decodeBundle)),
  updateConfig: (input) =>
    Effect.runPromise(
      requestJsonSync(baseUrl, "/api/skills-hub/config", putJson(input), decodeStatus),
    ),
  sync: (input) =>
    Effect.runPromise(
      requestJsonSync(baseUrl, "/api/skills-hub/sync", postJson(input ?? {}), decodeSyncResult),
    ),
  syncHarnesses: () =>
    Effect.runPromise(
      requestJsonSync(baseUrl, "/api/skills-hub/sync-harnesses", postJson(), decodeStatus),
    ),
  updateStandardsSync: (input) =>
    Effect.runPromise(
      requestJsonSync(baseUrl, "/api/skills-hub/standards-sync", putJson(input), decodeStatus),
    ),
  saveSkillFile: (id, input) =>
    Effect.runPromise(
      requestJsonSync(
        baseUrl,
        `/api/skills/${encodeURIComponent(id)}`,
        putJson(input),
        decodeSkillDetail,
      ),
    ),
  deleteSkill: (id) =>
    Effect.runPromise(
      requestJsonSync(
        baseUrl,
        `/api/skills/${encodeURIComponent(id)}`,
        { method: "DELETE" },
        decodeStatus,
      ),
    ),
  getRawSkillFile: (id, file) => {
    const query = file !== undefined ? `?file=${encodeURIComponent(file)}` : "";
    return Effect.runPromise(
      requestJsonSync(
        baseUrl,
        `/api/skills/${encodeURIComponent(id)}/raw${query}`,
        undefined,
        decodeRawFile,
      ),
    );
  },
  ensureEditorSession: () =>
    Effect.runPromise(
      requestJsonSync(baseUrl, "/api/skills-hub/editor-thread", postJson(), decodeEditorSession),
    ),
  getInvocations: () =>
    Effect.runPromise(
      requestJsonSync(baseUrl, "/api/skills-hub/invocations", undefined, decodeInvocations),
    ),
});
