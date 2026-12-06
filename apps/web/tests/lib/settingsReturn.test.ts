import { describe, expect, it } from "bun:test";
import {
  readSettingsReturn,
  rememberSettingsReturn,
  resolveSettingsReturn,
  returnProjectId,
  type ReturnStorage,
  type ReturnWorkspace,
} from "../../src/lib/settingsReturn.ts";

const loaded: ReturnWorkspace = {
  loading: false,
  error: null,
  threads: [{ id: "worker" }, { id: "captain" }],
  agents: [{ id: "ag-1", primaryThreadId: "captain" }],
};

const memoryStorage = (): ReturnStorage => {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
  };
};

const visit = (storage: ReturnStorage, ...hrefs: ReadonlyArray<string>) => {
  for (const href of hrefs) rememberSettingsReturn(href, storage);
  return resolveSettingsReturn(readSettingsReturn(storage), loaded);
};

describe("settings return target", () => {
  it.each([
    "/",
    "/threads/worker",
    "/bots/ag-1",
    "/issues?issue=QA-7",
    "/issues?issue=QA-7#activity",
  ])("returns to %s with its search and hash", (href) => {
    expect(visit(memoryStorage(), href, "/settings/general")).toBe(href);
  });

  it("keeps the target while moving between settings sections", () => {
    expect(
      visit(
        memoryStorage(),
        "/threads/worker",
        "/settings",
        "/settings/general",
        "/settings/stack?scope=agent&agentId=ag-1",
        "/settings/voice#models",
      ),
    ).toBe("/threads/worker");
  });

  it("uses the newest page when settings is opened again from elsewhere", () => {
    expect(
      visit(memoryStorage(), "/threads/worker", "/settings/general", "/issues", "/settings/git"),
    ).toBe("/issues");
  });

  it("falls back to home when settings was opened with no earlier page", () => {
    expect(visit(memoryStorage(), "/settings/appearance")).toBe("/");
  });

  it("falls back to home when storage is unavailable", () => {
    rememberSettingsReturn("/issues", null);
    expect(resolveSettingsReturn(readSettingsReturn(null), loaded)).toBe("/");
  });

  it("falls back to home when storage refuses access", () => {
    const blocked: ReturnStorage = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };
    expect(visit(blocked, "/issues")).toBe("/");
  });

  it.each([
    "https://example.com/threads/worker",
    "//example.com/threads/worker",
    "/\\example.com",
    "/\t/example.com",
    "/..//example.com",
    "//[",
    "javascript:alert(1)",
    "threads/worker",
    "/settings",
    "/settings/general",
    "/threads/../settings/general",
    "",
  ])("rejects %j as a stored target", (href) => {
    expect(resolveSettingsReturn(href, loaded)).toBe("/");
  });

  it("falls back to home when the thread was deleted", () => {
    expect(resolveSettingsReturn("/threads/gone", loaded)).toBe("/");
  });

  it.each(["/bots/gone", "/agents/gone"])(
    "falls back to home when the bot at %s was removed",
    (href) => {
      expect(resolveSettingsReturn(href, loaded)).toBe("/");
    },
  );

  it("returns to an agent's primary thread path, which redirects to the bot", () => {
    expect(
      resolveSettingsReturn("/threads/captain", { ...loaded, threads: [{ id: "worker" }] }),
    ).toBe("/threads/captain");
  });

  it.each([
    { name: "still loading", state: { loading: true, error: null } },
    { name: "failed to load", state: { loading: false, error: "offline" } },
  ])("keeps the target while the workspace is $name", ({ state }) => {
    expect(resolveSettingsReturn("/threads/worker", { ...state, threads: [], agents: [] })).toBe(
      "/threads/worker",
    );
  });
});

describe("returnProjectId", () => {
  const workspace = {
    threads: [{ id: "worker", projectId: "proj-thread" }],
    agents: [{ id: "ag-1", primaryThreadId: "captain", projectId: "proj-bot" }],
  };

  it("names the project of the bot Settings was opened from", () => {
    expect(returnProjectId("/bots/ag-1", workspace)).toBe("proj-bot");
  });

  it("names the project of the thread Settings was opened from", () => {
    expect(returnProjectId("/threads/worker", workspace)).toBe("proj-thread");
  });

  it("names the bot's project when its primary thread was the page", () => {
    expect(returnProjectId("/threads/captain", workspace)).toBe("proj-bot");
  });

  it("names no project when Settings was opened from a page outside any project", () => {
    expect(returnProjectId("/pulls", workspace)).toBeNull();
    expect(returnProjectId(null, workspace)).toBeNull();
    expect(returnProjectId("/bots/gone", workspace)).toBeNull();
  });
});
