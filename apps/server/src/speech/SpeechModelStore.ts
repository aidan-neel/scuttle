import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSPromises from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ServerConfig from "../config.ts";
import type { SpeechModel } from "./model.ts";
import { SpeechModelDownloadError } from "./speechErrors.ts";

export type ModelFile = Pick<SpeechModel, "id" | "filename" | "revision" | "size" | "sha256">;

interface SpeechModelDownloadProgress {
  readonly onProgress?: (downloaded: number) => void;
  readonly onVerificationStart?: () => void;
}

export type SpeechFetchFn = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export interface SpeechModelStoreOptions {
  readonly fetch?: SpeechFetchFn;
  readonly homeDir?: string;
  readonly platform?: NodeJS.Platform;
}

export class SpeechModelStore extends Context.Service<
  SpeechModelStore,
  {
    /** Cheap size check for status polls; never hashes the file. */
    readonly isReady: (model: ModelFile) => Effect.Effect<boolean>;
    /** The installed file once its SHA-256 has been verified, hashing it on first use. */
    readonly installedPath: (
      model: ModelFile,
    ) => Effect.Effect<string | undefined, SpeechModelDownloadError>;
    /** Links an existing verified copy or fetches from Hugging Face with resume support. */
    readonly download: (
      model: ModelFile,
      progress?: SpeechModelDownloadProgress,
    ) => Effect.Effect<string, SpeechModelDownloadError>;
    /** Installs catalog files already on this machine as symlinks (or hardlinks), never copies. */
    readonly link: (
      models: ReadonlyArray<ModelFile>,
      source: string,
    ) => Effect.Effect<ReadonlyArray<string>, SpeechModelDownloadError>;
    /** The outside file a linked model points at. */
    readonly linkedFrom: (model: ModelFile) => Effect.Effect<string | undefined>;
    /** Removes Scuttle's link/file and sidecars without deleting external linked targets. */
    readonly remove: (model: ModelFile) => Effect.Effect<void, SpeechModelDownloadError>;
  }
>()("scuttle/server/SpeechModelStore") {}

const DOWNLOAD_ATTEMPTS = 3;
const PARTIAL_FILENAME =
  /\.gguf\.[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.part$/i;
const LINK_SEARCH_DEPTH = 5;
const LINK_SEARCH_ENTRIES = 5_000;

const expandHomePath = (raw: string, homeDir: string): string => {
  if (raw === "~") return homeDir;
  if (raw.startsWith("~/") || raw.startsWith("~\\")) {
    return NodePath.join(homeDir, raw.slice(2));
  }
  return raw;
};

const statSafe = async (file: string): Promise<NodeFS.Stats | undefined> => {
  try {
    return await NodeFSPromises.stat(file);
  } catch {
    return undefined;
  }
};

const realPathSafe = async (file: string): Promise<string | undefined> => {
  try {
    return await NodeFSPromises.realpath(file);
  } catch {
    return undefined;
  }
};

const fileIdentity = (model: ModelFile, info: NodeFS.Stats): string =>
  [model.sha256, info.size, info.mtimeMs, info.dev, info.ino].join(":");

const expectedFile = async (model: ModelFile, file: string): Promise<NodeFS.Stats | undefined> => {
  const info = await statSafe(file);
  return info?.isFile() && info.size === model.size ? info : undefined;
};

const digestMatches = async (model: ModelFile, file: string): Promise<boolean> => {
  const hash = NodeCrypto.createHash("sha256");
  await new Promise<void>((resolve, reject) => {
    const stream = NodeFS.createReadStream(file);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve());
    stream.on("error", (err) => reject(err));
  });
  return hash.digest("hex") === model.sha256;
};

const walkFilesUnder = async (
  source: string,
): Promise<Array<{ readonly file: string; readonly size: number }>> => {
  const files: Array<{ readonly file: string; readonly size: number }> = [];
  const pending = [{ entry: source, depth: LINK_SEARCH_DEPTH }];
  for (let visited = 0; pending.length > 0 && visited < LINK_SEARCH_ENTRIES; visited += 1) {
    const { entry, depth } = pending.pop()!;
    const info = await statSafe(entry);
    if (info?.isFile()) {
      files.push({ file: entry, size: info.size });
    }
    if (!info?.isDirectory() || depth === 0) continue;
    let names: string[];
    try {
      names = await NodeFSPromises.readdir(entry);
    } catch {
      continue;
    }
    for (const name of names) {
      pending.push({ entry: NodePath.join(entry, name), depth: depth - 1 });
    }
  }
  return files;
};

const writePrivateFile = async (file: string, content: string): Promise<void> => {
  await NodeFSPromises.writeFile(file, content, { mode: 0o600 }).catch(() => undefined);
};

const removeQuietly = (file: string) =>
  NodeFSPromises.rm(file, { force: true }).catch(() => undefined);

const ioError = (modelId: string, cause: unknown) =>
  new SpeechModelDownloadError({
    modelId,
    reason: "io",
    detail: cause instanceof Error ? cause.message : String(cause),
  });

const make = (options: SpeechModelStoreOptions = {}) =>
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const fetchFn = options.fetch ?? fetch;
    const home = options.homeDir ?? NodeOS.homedir();
    const platform = options.platform ?? process.platform;
    const directory = NodePath.join(config.dataDir, "speech", "models");

    try {
      for (const name of NodeFS.readdirSync(directory)) {
        if (PARTIAL_FILENAME.test(name)) {
          NodeFS.rmSync(NodePath.join(directory, name), { force: true });
        }
      }
    } catch {
      // Directory may not exist yet.
    }

    const modelPath = (model: ModelFile) => NodePath.join(directory, model.filename);
    const appDataDirectories =
      platform === "darwin"
        ? [NodePath.join(home, "Library", "Application Support")]
        : platform === "win32"
          ? [NodePath.join(home, "AppData", "Roaming")]
          : [NodePath.join(home, ".local", "share"), NodePath.join(home, ".config")];

    const knownCopies = (model: ModelFile): ReadonlyArray<string> => [
      NodePath.join(
        home,
        ".cache",
        "huggingface",
        "hub",
        `models--${model.id.replace("/", "--")}`,
        "snapshots",
        model.revision,
        model.filename,
      ),
      ...appDataDirectories.map((appData) =>
        NodePath.join(appData, "com.pais.handy", "models", model.filename),
      ),
      NodePath.join(home, ".t3", "userdata", "speech", "models", model.filename),
    ];

    const corrupt = new Map<string, string>();

    const verifiedPath = async (
      model: ModelFile,
      file: string,
      onVerificationStart?: () => void,
    ): Promise<string | undefined> => {
      const info = await expectedFile(model, file);
      if (!info) return undefined;
      const marker = fileIdentity(model, info);
      if (corrupt.get(file) === marker) return undefined;
      const recorded = await NodeFSPromises.readFile(`${file}.verified`, "utf8").catch(
        () => undefined,
      );
      if (recorded === marker) return file;
      onVerificationStart?.();
      const valid = await digestMatches(model, file);
      if (!valid) corrupt.set(file, marker);
      const current = await expectedFile(model, file);
      if (!valid || !current || fileIdentity(model, current) !== marker) return undefined;
      await writePrivateFile(`${file}.verified`, marker);
      return file;
    };

    const linkModelsImpl = async (
      models: ReadonlyArray<ModelFile>,
      source: string,
    ): Promise<ReadonlyArray<string>> => {
      const root = NodePath.resolve(expandHomePath(source.trim(), home));
      await NodeFSPromises.mkdir(directory, { recursive: true });
      const linked: string[] = [];
      for (const { file, size } of await walkFilesUnder(root)) {
        for (const model of models) {
          if (model.size !== size || linked.includes(model.id)) continue;
          const finalPath = modelPath(model);
          if ((await realPathSafe(file)) === (await realPathSafe(finalPath))) continue;
          if (await verifiedPath(model, finalPath)) continue;
          const hashed = await expectedFile(model, file);
          if (!hashed || !(await digestMatches(model, file))) continue;
          const staged = `${finalPath}.${crypto.randomUUID()}.part`;
          let hardLinked = false;
          try {
            await NodeFSPromises.symlink(file, staged);
          } catch {
            await NodeFSPromises.link(file, staged);
            hardLinked = true;
          }
          const current = await expectedFile(model, staged);
          const marker = fileIdentity(model, hashed);
          if (!current || fileIdentity(model, current) !== marker) {
            await NodeFSPromises.rm(staged, { force: true });
            continue;
          }
          await NodeFSPromises.rename(staged, finalPath);
          if (hardLinked) {
            await writePrivateFile(`${finalPath}.source`, file);
          } else {
            await removeQuietly(`${finalPath}.source`);
          }
          await writePrivateFile(`${finalPath}.verified`, marker);
          linked.push(model.id);
        }
      }
      return linked;
    };

    const fetchInto = async (
      model: ModelFile,
      url: string,
      partialPath: string,
      offset: number,
      signal: AbortSignal,
      onProgress?: (downloaded: number) => void,
    ): Promise<number> => {
      const headers = offset > 0 ? { Range: `bytes=${offset}-` } : undefined;
      const response = await fetchFn(url, { headers, signal });
      const resumed = offset > 0 && response.status === 206;
      if (!resumed && response.status !== 200) {
        throw new SpeechModelDownloadError({
          modelId: model.id,
          reason: "status",
          status: response.status,
        });
      }
      if (resumed) {
        const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(
          response.headers.get("content-range") ?? "",
        );
        if (
          !range ||
          Number(range[1]) !== offset ||
          Number(range[2]) !== model.size - 1 ||
          Number(range[3]) !== model.size
        ) {
          throw new SpeechModelDownloadError({ modelId: model.id, reason: "range" });
        }
      }
      const start = resumed ? offset : 0;
      const rawLength = response.headers.get("content-length");
      if (
        rawLength !== null &&
        Number.isFinite(Number(rawLength)) &&
        Number(rawLength) !== model.size - start
      ) {
        throw new SpeechModelDownloadError({ modelId: model.id, reason: "size" });
      }
      let downloaded = start;
      onProgress?.(downloaded);
      if (!response.body) {
        if (downloaded !== model.size) {
          throw new SpeechModelDownloadError({ modelId: model.id, reason: "size" });
        }
        return downloaded;
      }
      const writer = NodeFS.createWriteStream(partialPath, {
        flags: resumed ? "a" : "w",
        mode: 0o600,
      });
      const reader = response.body.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          downloaded += value.byteLength;
          if (downloaded > model.size) {
            throw new SpeechModelDownloadError({ modelId: model.id, reason: "size" });
          }
          await new Promise<void>((resolve, reject) => {
            writer.write(value, (err) => (err ? reject(err) : resolve()));
          });
          onProgress?.(downloaded);
        }
      } finally {
        await reader.cancel().catch(() => undefined);
        await new Promise<void>((resolve) => writer.end(() => resolve()));
      }
      return downloaded;
    };

    const fetchFromHub = async (
      model: ModelFile,
      finalPath: string,
      signal: AbortSignal,
      progress: SpeechModelDownloadProgress,
    ): Promise<string> => {
      const url = `https://huggingface.co/${model.id}/resolve/${model.revision}/${model.filename}`;
      const partialPath = `${finalPath}.${crypto.randomUUID()}.part`;
      try {
        for (let attempt = 1; attempt <= DOWNLOAD_ATTEMPTS; attempt += 1) {
          signal.throwIfAborted();
          const offset = (await statSafe(partialPath))?.size ?? 0;
          if (offset === model.size) break;
          try {
            const downloaded = await fetchInto(
              model,
              url,
              partialPath,
              offset,
              signal,
              progress.onProgress,
            );
            if (downloaded === model.size) break;
          } catch (error) {
            const retryable =
              !signal.aborted &&
              attempt < DOWNLOAD_ATTEMPTS &&
              !(error instanceof SpeechModelDownloadError);
            if (!retryable) throw error;
          }
        }

        progress.onVerificationStart?.();
        const complete = await expectedFile(model, partialPath);
        if (!complete) throw new SpeechModelDownloadError({ modelId: model.id, reason: "size" });
        if (!(await digestMatches(model, partialPath))) {
          throw new SpeechModelDownloadError({ modelId: model.id, reason: "verification" });
        }

        await NodeFSPromises.rename(partialPath, finalPath);
        await removeQuietly(`${finalPath}.source`);
        const info = await NodeFSPromises.stat(finalPath);
        await writePrivateFile(`${finalPath}.verified`, fileIdentity(model, info));
        return finalPath;
      } catch (error) {
        await removeQuietly(partialPath);
        throw error;
      }
    };

    const download = Effect.fn("SpeechModelStore.download")(function* (
      model: ModelFile,
      progress: SpeechModelDownloadProgress = {},
    ) {
      const finalPath = modelPath(model);
      return yield* Effect.tryPromise({
        try: async (signal) => {
          await NodeFSPromises.mkdir(directory, { recursive: true });
          const existing = await verifiedPath(model, finalPath, progress.onVerificationStart);
          if (existing) return existing;

          for (const copy of knownCopies(model)) {
            const linked = await linkModelsImpl([model], copy).catch(() => []);
            if (linked.length > 0) return finalPath;
          }

          return await fetchFromHub(model, finalPath, signal, progress);
        },
        catch: (cause) =>
          cause instanceof SpeechModelDownloadError ? cause : ioError(model.id, cause),
      });
    });

    return SpeechModelStore.of({
      link: Effect.fn("SpeechModelStore.link")((models, source) =>
        Effect.tryPromise({
          try: () => linkModelsImpl(models, source),
          catch: (cause) => ioError(source, cause),
        }),
      ),
      linkedFrom: Effect.fn("SpeechModelStore.linkedFrom")((model) =>
        Effect.promise(async () => {
          const target = modelPath(model);
          try {
            return await NodeFSPromises.readlink(target);
          } catch {
            return await NodeFSPromises.readFile(`${target}.source`, "utf8").catch(() => undefined);
          }
        }),
      ),
      isReady: Effect.fn("SpeechModelStore.isReady")((model) =>
        Effect.promise(async () => {
          const target = modelPath(model);
          const info = await expectedFile(model, target);
          return info !== undefined && corrupt.get(target) !== fileIdentity(model, info);
        }),
      ),
      installedPath: Effect.fn("SpeechModelStore.installedPath")((model) =>
        Effect.tryPromise({
          try: async () => {
            const file = modelPath(model);
            const verified = await verifiedPath(model, file);
            if (verified) return verified;
            const info = await NodeFSPromises.stat(file).catch((cause: unknown) => {
              if (cause instanceof Error && "code" in cause && cause.code === "ENOENT")
                return undefined;
              throw cause;
            });
            if (!info) return undefined;
            throw new SpeechModelDownloadError({
              modelId: model.id,
              reason: info.size === model.size ? "verification" : "size",
            });
          },
          catch: (cause) =>
            cause instanceof SpeechModelDownloadError ? cause : ioError(model.id, cause),
        }),
      ),
      download,
      remove: Effect.fn("SpeechModelStore.remove")((model) =>
        Effect.tryPromise({
          try: async () => {
            const file = modelPath(model);
            await NodeFSPromises.rm(file, { force: true });
            await NodeFSPromises.rm(`${file}.verified`, { force: true });
            await NodeFSPromises.rm(`${file}.source`, { force: true });
          },
          catch: (cause) => ioError(model.id, cause),
        }),
      ),
    });
  });

export const makeLayer = (options?: SpeechModelStoreOptions) =>
  Layer.effect(SpeechModelStore, make(options));
export const layer = makeLayer();
