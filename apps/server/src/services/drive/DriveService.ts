import * as fs from "node:fs";
import * as path from "node:path";
import type { DriveEntry, DriveFileContent, DriveScope } from "@scuttle/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";
import { ServerConfig } from "../../config.ts";
import {
  commitDriveChange,
  listDriveRevisions,
  readDriveFileAtRevision,
  restoreDriveRevision,
} from "./driveGit.ts";
import { driveError, resolveDriveFile, scopeRoot } from "./drivePaths.ts";
import { captainDirectories, captainTemplates, type CaptainStarter } from "./driveTemplates.ts";

export { DriveError } from "./drivePaths.ts";

interface CrewContextInput {
  readonly projectId: string;
  readonly captainThreadId?: string;
  readonly maxChars?: number;
  readonly forCaptain?: boolean;
}

function atomicWrite(file: string, content: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = path.join(path.dirname(file), `.${crypto.randomUUID()}.tmp`);
  try {
    fs.writeFileSync(temp, content, { flag: "wx", mode: 0o600 });
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

function document(file: string, relative: string) {
  return {
    path: relative,
    content: fs.readFileSync(file, "utf8"),
    updatedAt: fs.statSync(file).mtime.toISOString(),
  };
}

const io = <T>(run: () => T) => Effect.try({ try: run, catch: driveError });

function readInstructions(file: string, chars: number) {
  const fd = fs.openSync(file, "r");
  try {
    const bytes = Buffer.alloc(Math.min(fs.fstatSync(fd).size, 4 * chars));
    return bytes.toString("utf8", 0, fs.readSync(fd, bytes));
  } finally {
    fs.closeSync(fd);
  }
}

export function crewDocuments(root: string, input: CrewContextInput) {
  const files = [
    resolveDriveFile(root, "global", "", "AGENTS.md"),
    resolveDriveFile(root, "project", input.projectId, "AGENTS.md"),
  ];
  if (input.captainThreadId !== undefined) {
    files.push(resolveDriveFile(root, "captain", input.captainThreadId, "CREW.md"));
    if (input.forCaptain) {
      files.push(
        resolveDriveFile(root, "captain", input.captainThreadId, "AGENTS.md"),
        resolveDriveFile(root, "captain", input.captainThreadId, "NOTES.md"),
      );
    }
  }
  const paths = files.filter((file) => fs.existsSync(file));
  const max = Math.max(0, input.maxChars ?? 12000);
  let remaining = max;
  return paths.map((file, index) => {
    const name = path.relative(root, file).split(path.sep).join("/");
    if (index) remaining = Math.max(0, remaining - 2);
    const body = remaining ? readInstructions(file, remaining) : "";
    const text = body.trim() ? ("## " + name + "\n" + body).slice(0, remaining) : "";
    remaining -= text.length;
    return { file, name, text };
  });
}

export function resolveEffectiveCrewContext(root: string, input: CrewContextInput) {
  const documents = crewDocuments(root, input);
  return {
    context: documents
      .map((d) => d.text)
      .filter(Boolean)
      .join("\n\n"),
    paths: documents.map((d) => d.file),
  };
}

function make(root: string) {
  const relative = (file: string) => path.relative(root, file).split(path.sep).join("/");
  const serial = Semaphore.makeUnsafe(1).withPermits(1);
  const read = Effect.fn("DriveService.readFile")(function* (
    scope: DriveScope,
    scopeId: string,
    p: string,
  ) {
    const file = yield* io(() => resolveDriveFile(root, scope, scopeId, p));
    const doc = yield* io(() => document(file, p));
    const [latest] = yield* listDriveRevisions(root, relative(file), 1);
    return { scope, scopeId, ...doc, revisionId: latest?.id ?? null } satisfies DriveFileContent;
  });

  return {
    ensureCaptainDrive: Effect.fn("DriveService.ensureCaptainDrive")(function* (
      id: string,
      input: CaptainStarter,
    ) {
      const { drivePath, paths } = yield* io(() => {
        const drivePath = scopeRoot(root, "captain", id);
        const paths: string[] = [];
        for (const [p, content] of Object.entries(captainTemplates(input))) {
          const file = resolveDriveFile(root, "captain", id, p);
          if (fs.existsSync(file)) continue;
          atomicWrite(file, content);
          paths.push(relative(file));
        }
        for (const dir of captainDirectories)
          fs.mkdirSync(resolveDriveFile(root, "captain", id, dir), { recursive: true });
        return { drivePath, paths };
      });
      if (paths.length) yield* commitDriveChange(root, paths, `Initialize Captain ${input.name}`);
      return drivePath;
    }, serial),
    listEntries: Effect.fn("DriveService.listEntries")(function* (
      scope: DriveScope,
      scopeId: string,
      subPath?: string,
      recursive = false,
    ) {
      const collect = (subPath: string | undefined, depth: number): DriveEntry[] => {
        const dir =
          subPath === undefined
            ? scopeRoot(root, scope, scopeId)
            : resolveDriveFile(root, scope, scopeId, subPath);
        const entries: DriveEntry[] = [];
        if (!fs.existsSync(dir)) return entries;
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          if (entry.name.toLowerCase() === ".git" || !(entry.isFile() || entry.isDirectory()))
            continue;
          const p = subPath ? `${subPath}/${entry.name}` : entry.name;
          const stat = fs.statSync(resolveDriveFile(root, scope, scopeId, p));
          entries.push({
            path: p,
            kind: entry.isDirectory() ? "dir" : "file",
            sizeBytes: stat.size,
            updatedAt: stat.mtime.toISOString(),
          });
        }
        entries.sort((a, b) => a.path.localeCompare(b.path));
        if (!recursive || depth >= 6) return entries;
        const nested = entries.flatMap((entry) =>
          entry.kind === "dir" ? collect(entry.path, depth + 1) : [],
        );
        return [...entries, ...nested];
      };
      return yield* io(() => collect(subPath, 0));
    }, serial),
    readFile: (scope: DriveScope, scopeId: string, p: string) => serial(read(scope, scopeId, p)),
    readFileAtRevision: Effect.fn("DriveService.readFileAtRevision")(function* (
      scope: DriveScope,
      scopeId: string,
      id: string,
      p: string,
    ) {
      const prefix = yield* io(() => relative(scopeRoot(root, scope, scopeId)));
      const file = yield* readDriveFileAtRevision(root, prefix, id, p);
      return { scope, scopeId, ...file } satisfies DriveFileContent;
    }, serial),
    writeFile: Effect.fn("DriveService.writeFile")(function* (
      scope: DriveScope,
      scopeId: string,
      p: string,
      content: string,
      message?: string,
    ) {
      const file = yield* io(() => resolveDriveFile(root, scope, scopeId, p));
      yield* io(() => atomicWrite(file, content));
      yield* commitDriveChange(
        root,
        [relative(file)],
        message?.trim() || `Write ${relative(file)}`,
      );
      return yield* read(scope, scopeId, p);
    }, serial),
    deleteFile: Effect.fn("DriveService.deleteFile")(function* (
      scope: DriveScope,
      scopeId: string,
      p: string,
      message?: string,
    ) {
      const file = yield* io(() => resolveDriveFile(root, scope, scopeId, p));
      yield* io(() => fs.unlinkSync(file));
      yield* commitDriveChange(
        root,
        [relative(file)],
        message?.trim() || `Delete ${relative(file)}`,
      );
    }, serial),
    listRevisions: Effect.fn("DriveService.listRevisions")(function* (
      scope: DriveScope,
      scopeId: string,
      limit?: number,
    ) {
      const prefix = yield* io(() => relative(scopeRoot(root, scope, scopeId)));
      return yield* listDriveRevisions(root, prefix, limit);
    }, serial),
    restoreRevision: Effect.fn("DriveService.restoreRevision")(function* (
      scope: DriveScope,
      scopeId: string,
      id: string,
      p?: string,
    ) {
      const prefix = yield* io(() => relative(scopeRoot(root, scope, scopeId)));
      return yield* restoreDriveRevision(root, prefix, id, p);
    }, serial),
    readDigest: Effect.fn("DriveService.readDigest")(function* (id: string) {
      return yield* io(() => {
        for (const p of ["DIGEST.md", "ONGOING.md", "NOTES.md"]) {
          const file = resolveDriveFile(root, "captain", id, p);
          if (fs.existsSync(file)) return document(file, p);
        }
        return null;
      });
    }, serial),
    resolveEffectiveCrewContext: Effect.fn("DriveService.resolveEffectiveCrewContext")(function* (
      input: CrewContextInput,
    ) {
      return yield* io(() => resolveEffectiveCrewContext(root, input));
    }, serial),
  };
}

export class DriveService extends Context.Service<DriveService, ReturnType<typeof make>>()(
  "scuttle/server/DriveService",
) {
  static readonly layer = Layer.effect(
    DriveService,
    Effect.map(ServerConfig, (config) => make(path.resolve(config.dataDir, "drive"))),
  );
  static layerWithRoot(root: string) {
    return Layer.sync(DriveService, () => make(path.resolve(root)));
  }
}
export const layer = DriveService.layer;
export const layerWithRoot = DriveService.layerWithRoot;
