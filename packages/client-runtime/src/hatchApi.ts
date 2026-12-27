import { type HatchMachineInput, HatchSizeList, HatchStatus } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { lazyDecode, postJson, requestJsonSync } from "./httpHelpers.ts";

const decodeStatus = lazyDecode(HatchStatus);
const decodeSizes = lazyDecode(HatchSizeList);

const ROOT = "/api/hatch";

export interface ScuttleHatchApi {
  readonly status: () => Promise<HatchStatus>;
  readonly connect: (address: string) => Promise<HatchStatus>;
  readonly disconnect: () => Promise<HatchStatus>;
  readonly sizes: () => Promise<HatchSizeList>;
  readonly createMachine: (input: HatchMachineInput) => Promise<HatchStatus>;
  readonly retryMachine: () => Promise<HatchStatus>;
}

export const createScuttleHatchApi = (baseUrl?: string): ScuttleHatchApi => {
  const status = (path: string, init?: RequestInit) =>
    Effect.runPromise(requestJsonSync(baseUrl, path, init, decodeStatus));

  return {
    status: () => status(ROOT),
    connect: (address) => status(`${ROOT}/connect`, postJson({ address })),
    disconnect: () => status(ROOT, { method: "DELETE" }),
    sizes: () =>
      Effect.runPromise(requestJsonSync(baseUrl, `${ROOT}/sizes`, undefined, decodeSizes)),
    createMachine: (input) => status(`${ROOT}/machines`, postJson(input)),
    retryMachine: () => status(`${ROOT}/machines/retry`, postJson()),
  };
};
