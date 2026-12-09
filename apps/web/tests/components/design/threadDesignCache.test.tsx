import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { DesignFile, DesignFileDetail } from "@scuttle/contracts";
import type { DesignFileId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { act } from "react";
import type { Root } from "react-dom/client";

type HookModule = typeof import("../../../src/components/design/useThreadDesign.ts");

const EVENTS = Bun.resolveSync("../../../src/lib/platformEvents.ts", import.meta.dir);
const AT = "2026-12-08T10:00:00.000Z";
const THREAD = "thread-1";

const decodeFile = Schema.decodeUnknownSync(DesignFile);
const decodeDetail = Schema.decodeUnknownSync(DesignFileDetail);

const FILE_A = decodeFile({
  id: "file-a",
  threadId: THREAD,
  name: "Alpha",
  createdAt: AT,
  updatedAt: AT,
});
const FILE_B = decodeFile({
  id: "file-b",
  threadId: THREAD,
  name: "Beta",
  createdAt: AT,
  updatedAt: "2026-12-08T09:00:00.000Z",
});
const detailOf = (file: DesignFile) => decodeDetail({ file, pages: [], tokens: [], artboards: [] });

const detailReads: string[] = [];
let gate: Promise<void> | null = null;

const fakeApi = {
  listDesignFiles: async () => [FILE_A, FILE_B],
  getDesignPresence: async () => null,
  getDesignFile: async (id: string) => {
    detailReads.push(id);
    if (gate !== null) await gate;

    return detailOf(id === FILE_A.id ? FILE_A : FILE_B);
  },
};

let originals: object = {};
let hook: HookModule;
let reactDom: typeof import("react-dom/client");
let root: Root | null = null;

beforeAll(async () => {
  originals = { ...(await import(EVENTS)) };
  await mock.module(EVENTS, () => ({ ...originals, getPlatformApi: async () => fakeApi }));
  GlobalRegistrator.register({ url: "http://localhost:5173/" });
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  reactDom = await import("react-dom/client");
  hook = await import("../../../src/components/design/useThreadDesign.ts");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  detailReads.length = 0;
  gate = null;
});

afterAll(async () => {
  await mock.module(EVENTS, () => originals);
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const settle = (ms = 20) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));

function Probe({ preferred }: { readonly preferred: DesignFileId }) {
  const design = hook.useThreadDesign({
    threadId: THREAD,
    preferredFileId: preferred,
    active: true,
    onNewFile: () => undefined,
  });

  return <p>{`${design.activeFile?.name ?? "none"}:${design.detail.kind}`}</p>;
}

const mountProbe = async (preferred: DesignFileId) => {
  const host = document.createElement("div");
  document.body.append(host);
  root = reactDom.createRoot(host);
  await act(async () => root?.render(<Probe preferred={preferred} />));
  await settle();

  return host;
};

describe("design file detail cache", () => {
  test("fetches a warmed file once however often the menu item is hovered", async () => {
    hook.warmDesignFile(FILE_B.id);
    hook.warmDesignFile(FILE_B.id);
    await settle();
    hook.warmDesignFile(FILE_B.id);
    await settle();

    expect(detailReads.filter((id) => id === FILE_B.id)).toHaveLength(1);
  });

  test("shows a file that was warmed as ready at once while it revalidates", async () => {
    hook.warmDesignFile(FILE_B.id);
    await settle();
    detailReads.length = 0;
    let release: () => void = () => undefined;
    gate = new Promise((resolve) => {
      release = resolve;
    });

    const host = await mountProbe(FILE_B.id);

    expect(host.textContent).toBe("Beta:ready");
    expect(detailReads).toEqual([FILE_B.id]);
    release();
    await settle();
    expect(host.textContent).toBe("Beta:ready");
  });

  test("loads a file nobody warmed from scratch", async () => {
    let release: () => void = () => undefined;
    const cold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const read = fakeApi.getDesignFile;
    fakeApi.getDesignFile = async (id: string) => {
      await cold;

      return read(id);
    };
    try {
      const host = await mountProbe(FILE_A.id);
      expect(host.textContent).toBe("Alpha:loading");

      release();
      await settle();
      expect(host.textContent).toBe("Alpha:ready");
    } finally {
      fakeApi.getDesignFile = read;
    }
  });
});
