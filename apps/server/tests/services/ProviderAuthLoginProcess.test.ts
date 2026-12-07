import { afterEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import { ProviderId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { type AuthHarness, makeAuthHarness, pidIsAlive } from "../support/providerAuthHarness.ts";
import { useTempDirs } from "../support/tempDirs.ts";
import { waitUntil } from "../support/wait.ts";

const temp = useTempDirs();
const claude = ProviderId.make("claude");
let harness: AuthHarness | undefined;

afterEach(async () => {
  await harness?.dispose();
  harness = undefined;
});

const setup = async (
  options: Parameters<typeof makeAuthHarness>[1] = {},
  env: Record<string, string> = {},
) => {
  harness = makeAuthHarness(temp.make("scuttle-auth-proc-"), options);
  await harness.useFake("claude", env);
  return harness;
};

const recordedPids = (h: AuthHarness): ReadonlyArray<number> =>
  NodeFS.readdirSync(h.fakeDir)
    .filter((name) => name.startsWith("pid-"))
    .map((name) => Number(name.slice(4)));

describe("provider login process supervision", () => {
  it("keeps exactly one live child when two logins start at the same time", async () => {
    const h = await setup();
    await h.auth((s) => s.startLogin(claude));
    await h.waitForState("claude", "awaiting_user");

    const [first, second] = await Promise.all([
      h.auth((s) => s.startLogin(claude)),
      h.auth((s) => s.startLogin(claude)),
    ]);
    await h.waitForState("claude", "awaiting_user");
    await Bun.sleep(300);

    const current = await h.session(claude);
    const alive = recordedPids(h).filter(pidIsAlive);
    expect(new Set([first.id, second.id]).size).toBe(2);
    expect([first.id, second.id]).toContain(current.id);
    expect(alive).toHaveLength(1);

    await h.cancel(claude);
    await waitUntil(() => recordedPids(h).every((pid) => !pidIsAlive(pid)), 4_000);
  });

  it("kills the whole process tree, including grandchildren, on cancel", async () => {
    const h = await setup({}, { FAKE_MODE: "tree" });

    await h.auth((s) => s.startLogin(claude));
    await h.waitForState("claude", "awaiting_user");
    await waitUntil(() => NodeFS.existsSync(`${h.fakeDir}/grandchild`), 4_000);
    const grandchild = Number(h.readFake("grandchild"));
    expect(pidIsAlive(grandchild)).toBe(true);

    await h.cancel(claude);

    await waitUntil(() => !pidIsAlive(grandchild), 4_000);
    expect(pidIsAlive(h.fakePid())).toBe(false);
  });

  it("stops the CLI from opening its own browser on POSIX", async () => {
    if (process.platform === "win32") return;
    const h = await setup();

    await h.auth((s) => s.startLogin(claude));
    await h.waitForState("claude", "awaiting_user");

    expect(h.readFake("browser")).toBe("true");
    await h.cancel(claude);
  });

  it("keeps a successful sign-in when cancel arrives while verifying", async () => {
    const h = await setup({}, { FAKE_MODE: "ok", FAKE_STATUS_DELAY_MS: "700" });

    const started = await h.auth((s) => s.startLogin(claude));
    await h.waitForState("claude", "verifying");
    const cancelled = await h.cancel(claude);

    expect(cancelled.state.kind).toBe("verifying");
    expect(cancelled.id).toBe(started.id);
    expect((await h.waitForState("claude", "connected")).state).toEqual({ kind: "connected" });
  });

  it("fails with not_authenticated when verification runs past its deadline", async () => {
    const h = await setup(
      { verifyTimeoutMs: 400 },
      { FAKE_MODE: "ok", FAKE_STATUS_DELAY_MS: "3000" },
    );

    await h.auth((s) => s.startLogin(claude));
    const failed = await h.waitForState("claude", "failed");

    expect(failed.state).toMatchObject({ kind: "failed", reason: "not_authenticated" });
    expect(failed.state.kind === "failed" && failed.state.message).toContain("in time");
  });

  it("answers 409 for a code once the process has exited", async () => {
    const h = await setup({}, { FAKE_MODE: "ok" });

    const started = await h.auth((s) => s.startLogin(claude));
    await h.waitForState("claude", "connected");

    const error = await h.auth((s) => Effect.flip(s.submitLoginCode(claude, started.id, "x")));
    expect(error.httpStatus).toBe(409);
  });

  it("answers 409 when the session id was replaced by a newer login", async () => {
    const h = await setup();

    const first = await h.auth((s) => s.startLogin(claude));
    const second = await h.auth((s) => s.startLogin(claude));
    const stale = await h.auth((s) => Effect.flip(s.cancelLogin(claude, first.id)));

    expect(stale.httpStatus).toBe(409);
    expect(stale.message).toBe("This sign-in was replaced by a newer one.");
    expect((await h.session(claude)).id).toBe(second.id);
    await h.cancel(claude);
  });
});
