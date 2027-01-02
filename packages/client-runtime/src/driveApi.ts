import {
  CaptainDigest,
  DriveEntry,
  DriveFileContent,
  DriveRevision,
  type DriveScope,
  type RestoreDriveRevisionRequest,
  type WriteDriveFileRequest,
} from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  type ClientRequestOptions,
  lazyDecode,
  postJson,
  putJson,
  requestJsonSync,
  requestVoid,
} from "./httpHelpers.ts";

const entries = lazyDecode(Schema.Array(DriveEntry));
const tree = lazyDecode(
  Schema.Union([Schema.Struct({ tree: Schema.Array(DriveEntry) }), Schema.Array(DriveEntry)]),
);
const file = lazyDecode(DriveFileContent);
const revisions = lazyDecode(Schema.Array(DriveRevision));
const revision = lazyDecode(DriveRevision);
const digest = lazyDecode(Schema.NullOr(CaptainDigest));
const enc = encodeURIComponent;
const drivePath = (scope: DriveScope, id: string) =>
  `/api/drive/${scope}/${enc(scope === "global" && !id ? "global" : id)}`;
const filePath = (scope: DriveScope, id: string, path: string) =>
  `${drivePath(scope, id)}/file?path=${enc(path)}`;
type WriteInput = Pick<WriteDriveFileRequest, "path" | "content"> & {
  readonly commitMessage?: string;
};

export const createDriveApi = (baseUrl?: string, options?: ClientRequestOptions) => {
  const json = <A>(path: string, decode: (input: unknown) => A, init?: RequestInit) =>
    Effect.runPromise(requestJsonSync(baseUrl, path, init, decode, options));
  return {
    listTree: (scope: DriveScope, id: string) =>
      json(`${drivePath(scope, id)}/entries?recursive=1`, tree),
    listEntries: (scope: DriveScope, id: string, subPath?: string) =>
      json(`${drivePath(scope, id)}/entries${subPath ? `?subPath=${enc(subPath)}` : ""}`, entries),
    readFile: (scope: DriveScope, id: string, path: string) =>
      json(filePath(scope, id, path), file),
    readFileAtRevision: (scope: DriveScope, id: string, revisionId: string, path: string) =>
      json(
        `${drivePath(scope, id)}/revision-file?revisionId=${enc(revisionId)}&path=${enc(path)}`,
        file,
      ),
    writeFile: (scope: DriveScope, id: string, body: WriteInput) =>
      json(`${drivePath(scope, id)}/file`, file, putJson(body)),
    deleteFile: (scope: DriveScope, id: string, path: string) =>
      Effect.runPromise(
        requestVoid(baseUrl, filePath(scope, id, path), { method: "DELETE" }, options),
      ),
    listRevisions: (scope: DriveScope, id: string) =>
      json(`${drivePath(scope, id)}/revisions`, revisions),
    restoreRevision: (scope: DriveScope, id: string, body: RestoreDriveRevisionRequest) =>
      json(`${drivePath(scope, id)}/restore`, revision, postJson(body)),
    readDigest: (id: ThreadId) => json(`/api/threads/${enc(id)}/digest`, digest),
  };
};
export type ScuttleDriveApi = ReturnType<typeof createDriveApi>;
