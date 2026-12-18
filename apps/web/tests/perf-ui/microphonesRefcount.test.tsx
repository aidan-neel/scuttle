import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { act } from "react";
import type { Root } from "react-dom/client";
import { useMicrophoneInventory } from "../../src/speech/microphones.ts";

let client: typeof import("react-dom/client");
const roots: Root[] = [];

const permissionListeners = new WeakMap<object, Set<string>>();
let permissionAdds = 0;
let permissionRemoves = 0;
let enumerateCalls = 0;
let deviceChangeListeners = 0;
let mediaDevices: {
  enumerateDevices: () => Promise<ReadonlyArray<MediaDeviceInfo>>;
  addEventListener: (type: string) => void;
  removeEventListener: (type: string) => void;
};
let permission: {
  state: string;
  addEventListener: (type: string, listener: () => void) => void;
  removeEventListener: (type: string, listener: () => void) => void;
};

const listenersFor = (target: object) => {
  let set = permissionListeners.get(target);
  if (!set) {
    set = new Set();
    permissionListeners.set(target, set);
  }
  return set;
};

const install = () => {
  permission = {
    state: "prompt",
    addEventListener: (type) => {
      const set = listenersFor(permission);
      if (set.has(type)) return;
      set.add(type);
      permissionAdds += 1;
    },
    removeEventListener: (type) => {
      const set = listenersFor(permission);
      if (!set.delete(type)) return;
      permissionRemoves += 1;
    },
  };
  mediaDevices = {
    enumerateDevices: async () => {
      enumerateCalls += 1;
      return [];
    },
    addEventListener: (type) => {
      if (type === "devicechange") deviceChangeListeners += 1;
    },
    removeEventListener: (type) => {
      if (type === "devicechange") deviceChangeListeners -= 1;
    },
  };
  Object.defineProperty(navigator, "permissions", {
    configurable: true,
    value: { query: async () => permission },
  });
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: mediaDevices,
  });
};

const waitFor = async (check: () => boolean) => {
  const deadline = Date.now() + 500;
  while (!check() && Date.now() < deadline) await Bun.sleep(5);
  expect(check()).toBe(true);
};

function Probe({ enabled }: { readonly enabled: boolean }) {
  useMicrophoneInventory(enabled);
  return null;
}

const mount = async (enabled = true) => {
  const root = client.createRoot(document.createElement("div"));
  roots.push(root);
  await act(async () => root.render(<Probe enabled={enabled} />));
  return root;
};

const unmount = async (root: Root) => {
  await act(async () => root.unmount());
  roots.splice(roots.indexOf(root), 1);
};

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
});

beforeEach(() => {
  permissionAdds = 0;
  permissionRemoves = 0;
  enumerateCalls = 0;
  deviceChangeListeners = 0;
  install();
});

afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => root.unmount());
  Reflect.deleteProperty(navigator, "permissions");
  Reflect.deleteProperty(navigator, "mediaDevices");
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

describe("microphone inventory lifecycle", () => {
  test("does not query devices or permissions while disabled", async () => {
    await mount(false);
    await Bun.sleep(30);
    expect(enumerateCalls).toBe(0);
    expect(permissionAdds).toBe(0);
    expect(deviceChangeListeners).toBe(0);
  });

  test("shares one permission listener across consumers and removes it on the last unmount", async () => {
    const first = await mount();
    await waitFor(() => permissionAdds === 1);
    expect(deviceChangeListeners).toBe(1);

    const second = await mount();
    await Bun.sleep(30);
    expect(permissionAdds).toBe(1);
    expect(deviceChangeListeners).toBe(1);

    await unmount(first);
    expect(permissionRemoves).toBe(0);
    expect(deviceChangeListeners).toBe(1);

    await unmount(second);
    expect(permissionRemoves).toBe(1);
    expect(deviceChangeListeners).toBe(0);
  });
});
