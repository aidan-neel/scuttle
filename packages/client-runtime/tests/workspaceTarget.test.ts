import { describe, expect, test } from "bun:test";
import { EnvironmentId } from "@scuttle/contracts";
import {
  resolveTargetApiBaseUrl,
  resolveTargetAssetUrl,
  resolveTargetWsUrl,
  type WorkspaceTarget,
} from "../src/workspaceTarget.ts";

const local: WorkspaceTarget = { kind: "local" };
const remote: WorkspaceTarget = {
  kind: "remote",
  environmentId: EnvironmentId.make("env_b"),
  environmentName: "Workstation",
};

describe("workspace targets", () => {
  test("keeps local URLs untouched and prefixes remote API URLs", () => {
    expect(resolveTargetApiBaseUrl("http://127.0.0.1:4310", local)).toBe("http://127.0.0.1:4310");
    expect(resolveTargetApiBaseUrl("", local)).toBe("");
    expect(resolveTargetApiBaseUrl("http://127.0.0.1:4310/", remote)).toBe(
      "http://127.0.0.1:4310/api/environments/env_b/proxy",
    );
    expect(resolveTargetApiBaseUrl("", remote)).toBe("/api/environments/env_b/proxy");
  });

  test("resolves local and remote WebSocket URLs for browser and desktop origins", () => {
    expect(resolveTargetWsUrl("http://127.0.0.1:4310", local)).toBe("ws://127.0.0.1:4310/ws");
    expect(resolveTargetWsUrl("https://scuttle.example", remote)).toBe(
      "wss://scuttle.example/api/environments/env_b/ws",
    );
    expect(resolveTargetWsUrl("http://127.0.0.1:4310/", remote)).toBe(
      "ws://127.0.0.1:4310/api/environments/env_b/ws",
    );

    const previous = globalThis.location;
    Object.defineProperty(globalThis, "location", {
      configurable: true,
      value: { protocol: "http:", host: "localhost:5173" },
    });
    try {
      expect(resolveTargetWsUrl("", local)).toBe("ws://localhost:5173/ws");
      expect(resolveTargetWsUrl("", remote)).toBe("ws://localhost:5173/api/environments/env_b/ws");
    } finally {
      Object.defineProperty(globalThis, "location", {
        configurable: true,
        value: previous,
      });
    }
  });

  test("rewrites remote asset paths through the environment proxy", () => {
    const asset = "/api/preview/tabs/tab-1/screenshot?r=2";
    expect(resolveTargetAssetUrl("http://127.0.0.1:4310", local, asset)).toBe(
      "http://127.0.0.1:4310/api/preview/tabs/tab-1/screenshot?r=2",
    );
    expect(resolveTargetAssetUrl("", local, asset)).toBe(asset);
    expect(resolveTargetAssetUrl("http://127.0.0.1:4310/", remote, asset)).toBe(
      "http://127.0.0.1:4310/api/environments/env_b/proxy/api/preview/tabs/tab-1/screenshot?r=2",
    );
    expect(resolveTargetAssetUrl("", remote, "/api/design/artboards/a/screenshot?scale=1")).toBe(
      "/api/environments/env_b/proxy/api/design/artboards/a/screenshot?scale=1",
    );
  });
});
