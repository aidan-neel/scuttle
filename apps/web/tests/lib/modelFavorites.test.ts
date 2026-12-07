import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";

let favorites: typeof import("../../src/lib/modelFavorites.ts");

const withRejectedStorageWrites = (run: () => void) => {
  const real = globalThis.localStorage;
  const rejecting = {
    getItem: (key: string) => real.getItem(key),
    setItem: () => {
      throw new Error("QuotaExceededError");
    },
  };
  Object.defineProperty(globalThis, "localStorage", { value: rejecting, configurable: true });
  try {
    run();
  } finally {
    Object.defineProperty(globalThis, "localStorage", { value: real, configurable: true });
  }
};

beforeAll(async () => {
  GlobalRegistrator.register();
  favorites = await import("../../src/lib/modelFavorites.ts");
});

afterEach(() => {
  favorites.writeFavoriteModels([]);
  localStorage.clear();
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
});

describe("modelFavorites", () => {
  test("keeps a favorite change in memory and notifies listeners when storage rejects the write", () => {
    let notified = 0;
    const onChange = () => {
      notified += 1;
    };
    window.addEventListener("scuttle:favorites-changed", onChange);
    try {
      withRejectedStorageWrites(() => favorites.writeFavoriteModels(["claude::opus"]));

      expect(favorites.readFavoriteModels()).toEqual(["claude::opus"]);
      expect(notified).toBe(1);
    } finally {
      window.removeEventListener("scuttle:favorites-changed", onChange);
    }
  });

  test("reads storage again once a later write succeeds", () => {
    withRejectedStorageWrites(() => favorites.writeFavoriteModels(["claude::opus"]));
    favorites.writeFavoriteModels(["codex::gpt"]);
    localStorage.setItem("scuttle.favoriteModels.v1", JSON.stringify(["other-tab::model"]));

    expect(favorites.readFavoriteModels()).toEqual(["other-tab::model"]);
  });
});
