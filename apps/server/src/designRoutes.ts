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
import { jsonError, matchRoute, readAndDecode, readOptionalAndDecode } from "./httpHelpers.ts";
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

const errStatus = (err: unknown): number =>
  err instanceof DesignCanvasError ? err.httpStatus : 400;

const errMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));

const mapError = (err: unknown) => Effect.succeed(jsonError(errMessage(err), errStatus(err)));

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
    return design.listFiles(filter).pipe(
      Effect.map((files) => Response.json(files)),
      Effect.catch(mapError),
    );
  }

  if (upperMethod === "GET" && pathname === "/api/design/presence") {
    const rawThreadId = url.searchParams.get("threadId");
    if (!rawThreadId) {
      return Effect.succeed(jsonError("threadId query parameter is required.", 400));
    }
    return design.getPresence(ThreadId.make(rawThreadId)).pipe(
      Effect.map((presence) => Response.json(presence)),
      Effect.catch(mapError),
    );
  }

  if (upperMethod === "POST" && pathname === "/api/design/files") {
    return readAndDecode(req, CreateDesignFileInput).pipe(
      Effect.flatMap((input) => design.createFile(input)),
      Effect.map((created) => Response.json(created, { status: 201 })),
      Effect.catch(mapError),
    );
  }

  const filePages = matchRoute(pathname, /^\/api\/design\/files\/([^/]+)\/pages$/);
  if (upperMethod === "POST" && filePages !== null) {
    const fileId = DesignFileId.make(filePages[0]!);
    return readAndDecode(req, CreateDesignPageInput).pipe(
      Effect.flatMap((input) => design.createPage(fileId, input)),
      Effect.map((page) => Response.json(page, { status: 201 })),
      Effect.catch(mapError),
    );
  }

  const fileTokens = matchRoute(pathname, /^\/api\/design\/files\/([^/]+)\/tokens$/);
  if (upperMethod === "PUT" && fileTokens !== null) {
    const fileId = DesignFileId.make(fileTokens[0]!);
    return readAndDecode(req, UpsertDesignTokensInput).pipe(
      Effect.flatMap((input) => design.upsertTokens(fileId, input)),
      Effect.map((tokens) => Response.json(tokens)),
      Effect.catch(mapError),
    );
  }

  const fileSelection = matchRoute(pathname, /^\/api\/design\/files\/([^/]+)\/selection$/);
  if (upperMethod === "PUT" && fileSelection !== null) {
    const fileId = DesignFileId.make(fileSelection[0]!);
    return readAndDecode(req, UpdateDesignSelectionInput).pipe(
      Effect.flatMap((input) => design.setSelection(fileId, input)),
      Effect.map((selection) => Response.json(selection)),
      Effect.catch(mapError),
    );
  }

  const fileArtboards = matchRoute(pathname, /^\/api\/design\/files\/([^/]+)\/artboards$/);
  if (upperMethod === "POST" && fileArtboards !== null) {
    const fileId = DesignFileId.make(fileArtboards[0]!);
    return readAndDecode(req, CreateDesignArtboardInput).pipe(
      Effect.flatMap((input) => design.createArtboard(fileId, input)),
      Effect.map((artboard) => Response.json(artboard, { status: 201 })),
      Effect.catch(mapError),
    );
  }

  const fileComments = matchRoute(pathname, /^\/api\/design\/files\/([^/]+)\/comments$/);
  if (fileComments !== null) {
    const fileId = DesignFileId.make(fileComments[0]!);
    if (upperMethod === "GET") {
      const includeResolved = url.searchParams.get("includeResolved") === "true";
      return design.listComments(fileId, { includeResolved }).pipe(
        Effect.map((comments) => Response.json(comments)),
        Effect.catch(mapError),
      );
    }
    if (upperMethod === "POST") {
      return readAndDecode(req, CreateDesignCommentInput).pipe(
        Effect.flatMap((input) => design.createComment(fileId, input)),
        Effect.map((comment) => Response.json(comment, { status: 201 })),
        Effect.catch(mapError),
      );
    }
  }

  const commentById = matchRoute(pathname, /^\/api\/design\/comments\/([^/]+)$/);
  if (commentById !== null) {
    const commentId = DesignCommentId.make(commentById[0]!);
    if (upperMethod === "PATCH") {
      return readAndDecode(req, UpdateDesignCommentInput).pipe(
        Effect.flatMap((input) => design.updateComment(commentId, input)),
        Effect.map((comment) => Response.json(comment)),
        Effect.catch(mapError),
      );
    }
    if (upperMethod === "DELETE") {
      return design.deleteComment(commentId).pipe(
        Effect.map(() => new Response(null, { status: 204 })),
        Effect.catch(mapError),
      );
    }
  }

  const fileById = matchRoute(pathname, /^\/api\/design\/files\/([^/]+)$/);
  if (fileById !== null) {
    const fileId = DesignFileId.make(fileById[0]!);
    if (upperMethod === "GET") {
      return design.getFileDetail(fileId).pipe(
        Effect.map((detail) => Response.json(detail)),
        Effect.catch(mapError),
      );
    }
    if (upperMethod === "DELETE") {
      return design.deleteFile(fileId).pipe(
        Effect.map(() => new Response(null, { status: 204 })),
        Effect.catch(mapError),
      );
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
      return readAndDecode(req, WriteDesignHtmlInput).pipe(
        Effect.flatMap((input) => design.writeHtml(artboardId, input)),
        Effect.map((result) => Response.json(result)),
        Effect.catch(mapError),
      );
    }

    if (upperMethod === "POST" && action === "styles") {
      return readAndDecode(req, UpdateDesignStylesInput).pipe(
        Effect.flatMap((input) => design.updateStyles(artboardId, input)),
        Effect.map((artboard) => Response.json(artboard)),
        Effect.catch(mapError),
      );
    }

    if (upperMethod === "POST" && action === "text") {
      return readAndDecode(req, SetDesignTextInput).pipe(
        Effect.flatMap((input) => design.setTextContent(artboardId, input)),
        Effect.map((artboard) => Response.json(artboard)),
        Effect.catch(mapError),
      );
    }

    if (upperMethod === "GET" && action === "tree") {
      const rawDepth = url.searchParams.get("maxDepth");
      const parsedDepth = rawDepth !== null ? Number.parseInt(rawDepth, 10) : undefined;
      const maxDepth =
        parsedDepth !== undefined && Number.isFinite(parsedDepth) ? parsedDepth : undefined;
      return design.getTreeSummary(artboardId, maxDepth).pipe(
        Effect.map((summary) => Response.json(summary)),
        Effect.catch(mapError),
      );
    }

    if (upperMethod === "GET" && action === "jsx") {
      const fmtOpt = decodeJsxFormat(url.searchParams.get("format") ?? "tailwind");
      const format = fmtOpt._tag === "Some" ? fmtOpt.value : "tailwind";
      const includeNodeIds = url.searchParams.get("includeNodeIds") === "true";
      const nodeId = url.searchParams.get("nodeId") ?? undefined;
      const componentName = url.searchParams.get("componentName") ?? undefined;
      return design
        .getJsx(artboardId, {
          format,
          includeNodeIds,
          ...omitUndefined({
            nodeId: nodeId || undefined,
            componentName: componentName || undefined,
          }),
        })
        .pipe(
          Effect.map((res) => Response.json(res)),
          Effect.catch(mapError),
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
        Effect.catch(mapError),
      );
    }

    if (upperMethod === "POST" && action === "export") {
      return readOptionalAndDecode(req, ExportRequestSchema, {}).pipe(
        Effect.flatMap((opts) => design.exportArtboard(artboardId, opts)),
        Effect.map((exported) => Response.json(exported)),
        Effect.catch(mapError),
      );
    }

    if (upperMethod === "POST" && action === "computed-styles") {
      return readAndDecode(req, ComputedStylesRequestSchema).pipe(
        Effect.flatMap((body) => design.getComputedStyles(artboardId, body.nodeIds)),
        Effect.map((styles) => Response.json(styles)),
        Effect.catch(mapError),
      );
    }
  }

  const artboardById = matchRoute(pathname, /^\/api\/design\/artboards\/([^/]+)$/);
  if (artboardById !== null) {
    const artboardId = DesignArtboardId.make(artboardById[0]!);
    if (upperMethod === "PATCH") {
      return readAndDecode(req, UpdateDesignArtboardInput).pipe(
        Effect.flatMap((input) => design.updateArtboard(artboardId, input)),
        Effect.map((artboard) => Response.json(artboard)),
        Effect.catch(mapError),
      );
    }
    if (upperMethod === "DELETE") {
      return design.deleteArtboard(artboardId).pipe(
        Effect.map(() => new Response(null, { status: 204 })),
        Effect.catch(mapError),
      );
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
