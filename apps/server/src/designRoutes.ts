import { omitUndefined } from "@scuttle/shared/object";
import {
  CreateDesignArtboardInput,
  CreateDesignCommentInput,
  CreateDesignFileInput,
  CreateDesignPageInput,
  DesignJsxFormat,
  SetDesignTextInput,
  UpdateDesignArtboardInput,
  UpdateDesignCommentInput,
  UpdateDesignSelectionInput,
  UpdateDesignStylesInput,
  UpsertDesignTokensInput,
  WriteDesignHtmlInput,
} from "@scuttle/contracts";
import {
  DesignArtboardId,
  DesignCommentId,
  DesignFileId,
  ProjectId,
  ThreadId,
} from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  jsonError,
  makeResponders,
  matchRoute,
  readAndDecode,
  readOptionalAndDecode,
} from "./httpHelpers.ts";
import * as DesignCanvasService from "./services/DesignCanvasService.ts";
import { DesignCanvasError } from "./services/design/designErrors.ts";

type DesignCanvasShape = DesignCanvasService.DesignCanvasService["Service"];

const ExportRequestSchema = Schema.Struct({
  nodeId: Schema.optionalKey(Schema.String),
  scale: Schema.optionalKey(Schema.Number),
  saveDir: Schema.optionalKey(Schema.String),
});

const ComputedStylesRequestSchema = Schema.Struct({
  nodeIds: Schema.Array(Schema.String),
});

const decodeJsxFormat = Schema.decodeUnknownOption(DesignJsxFormat);

const toErrorResponse = (err: { readonly message: string }): Response =>
  jsonError(err.message, err instanceof DesignCanvasError ? err.httpStatus : 400);

const { respond, respondEmpty } = makeResponders(toErrorResponse);

export const handleDesignRoute = (
  req: Request,
  url: URL,
  design: DesignCanvasShape,
  method: string,
): Effect.Effect<Response | null> => {
  const pathname = url.pathname;
  const upperMethod = method.toUpperCase();

  if (upperMethod === "GET" && pathname === "/api/design/files") {
    const rawProjectId = url.searchParams.get("projectId");
    const rawThreadId = url.searchParams.get("threadId");
    const filter = {
      ...(rawProjectId ? { projectId: ProjectId.make(rawProjectId) } : {}),
      ...(rawThreadId ? { threadId: ThreadId.make(rawThreadId) } : {}),
    };
    return respond(design.listFiles(filter));
  }

  if (upperMethod === "GET" && pathname === "/api/design/presence") {
    const rawThreadId = url.searchParams.get("threadId");
    if (!rawThreadId) {
      return Effect.succeed(jsonError("threadId query parameter is required.", 400));
    }
    return respond(design.getPresence(ThreadId.make(rawThreadId)));
  }

  if (upperMethod === "POST" && pathname === "/api/design/files") {
    return respond(
      readAndDecode(req, CreateDesignFileInput).pipe(
        Effect.flatMap((input) => design.createFile(input)),
      ),
      201,
    );
  }

  const filePages = matchRoute(pathname, /^\/api\/design\/files\/([^/]+)\/pages$/);
  if (upperMethod === "POST" && filePages !== null) {
    const fileId = DesignFileId.make(filePages[0]!);
    return respond(
      readAndDecode(req, CreateDesignPageInput).pipe(
        Effect.flatMap((input) => design.createPage(fileId, input)),
      ),
      201,
    );
  }

  const fileTokens = matchRoute(pathname, /^\/api\/design\/files\/([^/]+)\/tokens$/);
  if (upperMethod === "PUT" && fileTokens !== null) {
    const fileId = DesignFileId.make(fileTokens[0]!);
    return respond(
      readAndDecode(req, UpsertDesignTokensInput).pipe(
        Effect.flatMap((input) => design.upsertTokens(fileId, input)),
      ),
    );
  }

  const fileSelection = matchRoute(pathname, /^\/api\/design\/files\/([^/]+)\/selection$/);
  if (upperMethod === "PUT" && fileSelection !== null) {
    const fileId = DesignFileId.make(fileSelection[0]!);
    return respond(
      readAndDecode(req, UpdateDesignSelectionInput).pipe(
        Effect.flatMap((input) => design.setSelection(fileId, input)),
      ),
    );
  }

  const fileArtboards = matchRoute(pathname, /^\/api\/design\/files\/([^/]+)\/artboards$/);
  if (upperMethod === "POST" && fileArtboards !== null) {
    const fileId = DesignFileId.make(fileArtboards[0]!);
    return respond(
      readAndDecode(req, CreateDesignArtboardInput).pipe(
        Effect.flatMap((input) => design.createArtboard(fileId, input)),
      ),
      201,
    );
  }

  const fileComments = matchRoute(pathname, /^\/api\/design\/files\/([^/]+)\/comments$/);
  if (fileComments !== null) {
    const fileId = DesignFileId.make(fileComments[0]!);
    if (upperMethod === "GET") {
      const includeResolved = url.searchParams.get("includeResolved") === "true";
      return respond(design.listComments(fileId, { includeResolved }));
    }
    if (upperMethod === "POST") {
      return respond(
        readAndDecode(req, CreateDesignCommentInput).pipe(
          Effect.flatMap((input) => design.createComment(fileId, input)),
        ),
        201,
      );
    }
  }

  const commentById = matchRoute(pathname, /^\/api\/design\/comments\/([^/]+)$/);
  if (commentById !== null) {
    const commentId = DesignCommentId.make(commentById[0]!);
    if (upperMethod === "PATCH") {
      return respond(
        readAndDecode(req, UpdateDesignCommentInput).pipe(
          Effect.flatMap((input) => design.updateComment(commentId, input)),
        ),
      );
    }
    if (upperMethod === "DELETE") {
      return respondEmpty(design.deleteComment(commentId));
    }
  }

  const fileById = matchRoute(pathname, /^\/api\/design\/files\/([^/]+)$/);
  if (fileById !== null) {
    const fileId = DesignFileId.make(fileById[0]!);
    if (upperMethod === "GET") {
      return respond(design.getFileDetail(fileId));
    }
    if (upperMethod === "DELETE") {
      return respondEmpty(design.deleteFile(fileId));
    }
  }

  const artboardAction = matchRoute(
    pathname,
    /^\/api\/design\/artboards\/([^/]+)\/(write-html|styles|text|tree|jsx|screenshot|export|computed-styles)$/,
  );
  if (artboardAction !== null) {
    const artboardId = DesignArtboardId.make(artboardAction[0]!);
    const action = artboardAction[1]!;

    if (upperMethod === "POST" && action === "write-html") {
      return respond(
        readAndDecode(req, WriteDesignHtmlInput).pipe(
          Effect.flatMap((input) => design.writeHtml(artboardId, input)),
        ),
      );
    }

    if (upperMethod === "POST" && action === "styles") {
      return respond(
        readAndDecode(req, UpdateDesignStylesInput).pipe(
          Effect.flatMap((input) => design.updateStyles(artboardId, input)),
        ),
      );
    }

    if (upperMethod === "POST" && action === "text") {
      return respond(
        readAndDecode(req, SetDesignTextInput).pipe(
          Effect.flatMap((input) => design.setTextContent(artboardId, input)),
        ),
      );
    }

    if (upperMethod === "GET" && action === "tree") {
      const rawDepth = url.searchParams.get("maxDepth");
      const parsedDepth = rawDepth !== null ? Number.parseInt(rawDepth, 10) : undefined;
      const maxDepth =
        parsedDepth !== undefined && Number.isFinite(parsedDepth) ? parsedDepth : undefined;
      return respond(design.getTreeSummary(artboardId, maxDepth));
    }

    if (upperMethod === "GET" && action === "jsx") {
      const fmtOpt = decodeJsxFormat(url.searchParams.get("format") ?? "tailwind");
      const format = fmtOpt._tag === "Some" ? fmtOpt.value : "tailwind";
      const includeNodeIds = url.searchParams.get("includeNodeIds") === "true";
      const nodeId = url.searchParams.get("nodeId") ?? undefined;
      const componentName = url.searchParams.get("componentName") ?? undefined;
      return respond(
        design.getJsx(artboardId, {
          format,
          includeNodeIds,
          ...omitUndefined({
            nodeId: nodeId || undefined,
            componentName: componentName || undefined,
          }),
        }),
      );
    }

    if (upperMethod === "GET" && action === "screenshot") {
      const rawScale = url.searchParams.get("scale");
      const parsedScale = rawScale !== null ? Number.parseFloat(rawScale) : undefined;
      const scale = parsedScale !== undefined && Number.isFinite(parsedScale) ? parsedScale : 1;
      const nodeId = url.searchParams.get("nodeId") ?? undefined;
      return design.getScreenshot(artboardId, { scale, ...(nodeId ? { nodeId } : {}) }).pipe(
        Effect.map(
          (shot) =>
            new Response(new Uint8Array(shot.bytes), {
              status: 200,
              headers: {
                "Content-Type": "image/png",
                "Cache-Control": "no-store",
              },
            }),
        ),
        Effect.catch((err) => Effect.succeed(toErrorResponse(err))),
      );
    }

    if (upperMethod === "POST" && action === "export") {
      return respond(
        readOptionalAndDecode(req, ExportRequestSchema, {}).pipe(
          Effect.flatMap((opts) => design.exportArtboard(artboardId, opts)),
        ),
      );
    }

    if (upperMethod === "POST" && action === "computed-styles") {
      return respond(
        readAndDecode(req, ComputedStylesRequestSchema).pipe(
          Effect.flatMap((body) => design.getComputedStyles(artboardId, body.nodeIds)),
        ),
      );
    }
  }

  const artboardById = matchRoute(pathname, /^\/api\/design\/artboards\/([^/]+)$/);
  if (artboardById !== null) {
    const artboardId = DesignArtboardId.make(artboardById[0]!);
    if (upperMethod === "PATCH") {
      return respond(
        readAndDecode(req, UpdateDesignArtboardInput).pipe(
          Effect.flatMap((input) => design.updateArtboard(artboardId, input)),
        ),
      );
    }
    if (upperMethod === "DELETE") {
      return respondEmpty(design.deleteArtboard(artboardId));
    }
  }

  return Effect.succeed(null);
};

export const handleDesignApiRequest = (
  req: Request,
  url: URL,
): Effect.Effect<Response | null, never, DesignCanvasService.DesignCanvasService> =>
  Effect.gen(function* () {
    const design = yield* DesignCanvasService.DesignCanvasService;
    return yield* handleDesignRoute(req, url, design, req.method);
  });
