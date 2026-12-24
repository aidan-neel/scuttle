import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ServerConfig from "../../src/config.ts";
import * as SpeechModelStore from "../../src/speech/SpeechModelStore.ts";
import { removeDir } from "../support/removeDir.ts";

const makeTestModel = (bytes: Uint8Array, overrides: Partial<SpeechModelStore.ModelFile> = {}) => ({
  id: "test/model-gguf",
  revision: "rev-1",
  filename: "test-model.gguf",
  size: bytes.byteLength,
  sha256: NodeCrypto.createHash("sha256").update(bytes).digest("hex"),
  ...overrides,
});

const tempDirs: string[] = [];

const makeTempDir = () => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-speech-store-"));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  for (const dir of tempDirs.splice(0, tempDirs.length)) {
    removeDir(dir);
  }
});

const runWithStore = <A, E>(
  dataDir: string,
  storeOptions: SpeechModelStore.SpeechModelStoreOptions,
  fn: (store: SpeechModelStore.SpeechModelStore["Service"]) => Effect.Effect<A, E>,
) => {
  const configLayer = ServerConfig.layer({ dbPath: ":memory:", dataDir, port: 0 });
  const storeLayer = SpeechModelStore.makeLayer(storeOptions).pipe(Layer.provide(configLayer));
  return Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* SpeechModelStore.SpeechModelStore;
      return yield* fn(store);
    }).pipe(Effect.provide(storeLayer)),
  );
};

describe("SpeechModelStore", () => {
  test("links verified local file, verifies SHA-256, and leaves source intact on remove", async () => {
    const dataDir = makeTempDir();
    const homeDir = makeTempDir();
    const sourceRoot = makeTempDir();
    const bytes = new TextEncoder().encode("valid-gguf-payload-bytes");
    const model = makeTestModel(bytes);

    const nested = NodePath.join(sourceRoot, "a", "b");
    NodeFS.mkdirSync(nested, { recursive: true });
    const sourceFile = NodePath.join(nested, model.filename);
    NodeFS.writeFileSync(sourceFile, bytes);

    const result = await runWithStore(dataDir, { homeDir }, (store) =>
      Effect.gen(function* () {
        const linked = yield* store.link([model], sourceRoot);
        const ready = yield* store.isReady(model);
        const installed = yield* store.installedPath(model);
        const linkedFrom = yield* store.linkedFrom(model);
        yield* store.remove(model);
        const readyAfter = yield* store.isReady(model);
        return { linked, ready, installed, linkedFrom, readyAfter };
      }),
    );

    expect(result.linked).toEqual([model.id]);
    expect(result.ready).toBe(true);
    expect(result.installed).toBe(NodePath.join(dataDir, "speech", "models", model.filename));
    expect(result.linkedFrom).toBe(sourceFile);
    expect(result.readyAfter).toBe(false);
    expect(NodeFS.existsSync(sourceFile)).toBe(true);
  });

  test("rejects files with wrong SHA-256 digest", async () => {
    const dataDir = makeTempDir();
    const homeDir = makeTempDir();
    const sourceRoot = makeTempDir();
    const bytes = new TextEncoder().encode("corrupted-gguf-payload");
    const model = makeTestModel(bytes, { sha256: "0".repeat(64) });
    NodeFS.writeFileSync(NodePath.join(sourceRoot, model.filename), bytes);

    const modelsDir = NodePath.join(dataDir, "speech", "models");
    NodeFS.mkdirSync(modelsDir, { recursive: true });
    NodeFS.writeFileSync(NodePath.join(modelsDir, model.filename), bytes);

    const result = await runWithStore(dataDir, { homeDir }, (store) =>
      Effect.gen(function* () {
        const linked = yield* store.link([model], sourceRoot);
        const installed = yield* Effect.flip(store.installedPath(model));
        const readyAfterCheck = yield* store.isReady(model);
        return { linked, installed, readyAfterCheck };
      }),
    );

    expect(result.linked).toEqual([]);
    expect(result.installed.message).toContain("checksum mismatch");
    expect(result.readyAfterCheck).toBe(false);
  });

  test("a retry replaces a broken cache only after the new bytes verify", async () => {
    const dataDir = makeTempDir();
    const bytes = new TextEncoder().encode("valid-gguf");
    const model = makeTestModel(bytes);
    const dir = NodePath.join(dataDir, "speech", "models");
    NodeFS.mkdirSync(dir, { recursive: true });
    const file = NodePath.join(dir, model.filename);
    NodeFS.writeFileSync(file, bytes.subarray(0, 2));
    const wrong = new Uint8Array(bytes.length);
    let calls = 0;
    const fetch = async () => new Response(++calls === 1 ? wrong : bytes);
    await runWithStore(dataDir, { homeDir: dataDir, fetch }, (store) =>
      Effect.gen(function* () {
        expect((yield* Effect.flip(store.installedPath(model))).reason).toBe("size");
        expect((yield* Effect.flip(store.download(model))).reason).toBe("verification");
        expect(NodeFS.readdirSync(dir)).toEqual([model.filename]);
        NodeFS.writeFileSync(file, wrong);
        expect((yield* Effect.flip(store.installedPath(model))).reason).toBe("verification");
        expect(yield* store.download(model)).toBe(file);
        expect(yield* store.installedPath(model)).toBe(file);
        expect(NodeFS.readFileSync(file)).toEqual(Buffer.from(bytes));
      }),
    );
    expect(calls).toBe(2);
  });

  test("links known copy from ~/.t3/userdata/speech/models without network and supports Range downloads", async () => {
    const dataDir = makeTempDir();
    const homeDir = makeTempDir();
    const bytes = new TextEncoder().encode("local-t3-cached-model");
    const localModel = makeTestModel(bytes);

    const t3ModelsDir = NodePath.join(homeDir, ".t3", "userdata", "speech", "models");
    NodeFS.mkdirSync(t3ModelsDir, { recursive: true });
    NodeFS.writeFileSync(NodePath.join(t3ModelsDir, localModel.filename), bytes);

    let fetchCalls = 0;
    const remoteBytes = new TextEncoder().encode("0123456789abcdef");
    const remoteModel = makeTestModel(remoteBytes, {
      id: "test/remote-gguf",
      filename: "remote-model.gguf",
    });

    const mockFetch: SpeechModelStore.SpeechFetchFn = async (_input, init) => {
      fetchCalls += 1;
      const rangeHeader =
        init?.headers && !(init.headers instanceof Headers) && !Array.isArray(init.headers)
          ? init.headers.Range
          : undefined;
      if (fetchCalls === 1) {
        const half = remoteBytes.subarray(0, 8);
        let sent = false;
        return new Response(
          new ReadableStream({
            pull(controller) {
              if (!sent) {
                sent = true;
                controller.enqueue(half);
                return;
              }
              controller.error(new Error("connection dropped"));
            },
          }),
          {
            status: 200,
            headers: { "content-length": String(remoteBytes.byteLength) },
          },
        );
      }
      expect(rangeHeader).toBe("bytes=8-");
      const tail = remoteBytes.subarray(8);
      return new Response(tail, {
        status: 206,
        headers: {
          "content-range": `bytes 8-${remoteBytes.byteLength - 1}/${remoteBytes.byteLength}`,
          "content-length": String(tail.byteLength),
        },
      });
    };

    const progressUpdates: number[] = [];
    let verifiedCallback = false;

    const result = await runWithStore(dataDir, { homeDir, fetch: mockFetch }, (store) =>
      Effect.gen(function* () {
        const localPath = yield* store.download(localModel);
        expect(fetchCalls).toBe(0);
        const remotePath = yield* store.download(remoteModel, {
          onProgress: (n) => progressUpdates.push(n),
          onVerificationStart: () => {
            verifiedCallback = true;
          },
        });
        return { localPath, remotePath };
      }),
    );

    expect(NodeFS.existsSync(result.localPath)).toBe(true);
    expect(NodeFS.readFileSync(result.remotePath)).toEqual(Buffer.from(remoteBytes));
    expect(fetchCalls).toBe(2);
    expect(verifiedCallback).toBe(true);
    expect(progressUpdates.at(-1)).toBe(remoteBytes.byteLength);
  });
});
