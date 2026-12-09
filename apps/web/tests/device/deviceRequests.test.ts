import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { deviceServerBase } from "../../src/lib/device/deviceApi.ts";
import { refreshDeviceState } from "../../src/lib/device/deviceState.ts";

const realFetch = globalThis.fetch;
const realWindow = Reflect.get(globalThis, "window");

const setBridge = (bridge: unknown) => {
  Reflect.set(globalThis, "window", { scuttleDesktop: bridge });
};

beforeEach(() => setBridge(undefined));

afterEach(() => {
  globalThis.fetch = realFetch;
  Reflect.set(globalThis, "window", realWindow);
});

describe("deviceServerBase", () => {
  test("tries again after the desktop bridge failed once instead of keeping the rejection", async () => {
    setBridge({
      info: undefined,
      getDesktopInfo: () => Promise.reject(new Error("bridge not ready")),
    });
    const failed = await deviceServerBase().then(
      () => null,
      (error: unknown) => error,
    );
    expect(failed).toBeInstanceOf(Error);

    setBridge({ info: { serverUrl: "http://127.0.0.1:4820/" } });

    expect(await deviceServerBase()).toBe("http://127.0.0.1:4820");
    expect(await deviceServerBase()).toBe("http://127.0.0.1:4820");
  });
});

describe("refreshDeviceState", () => {
  const countRequests = () => {
    const state = { requests: 0 };
    globalThis.fetch = Object.assign(
      async () => {
        state.requests += 1;
        await new Promise((resolve) => setTimeout(resolve, 5));

        return new Response(JSON.stringify({ error: "down" }), { status: 500 });
      },
      { preconnect: realFetch.preconnect },
    );

    return state;
  };

  test("shares one request between callers that overlap", async () => {
    const state = countRequests();

    await Promise.all([refreshDeviceState(), refreshDeviceState(), refreshDeviceState()]);

    expect(state.requests).toBe(1);
  });

  test("starts a new request once the previous one has finished", async () => {
    const state = countRequests();

    await refreshDeviceState();
    await refreshDeviceState();

    expect(state.requests).toBe(2);
  });
});
