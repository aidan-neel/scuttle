import { describe, expect, it } from "bun:test";
import {
  cleanRemoteReason,
  readRemoteReason,
} from "../../src/services/environment/remote/remoteReason.ts";

describe("the reason a linked machine gives for a rejection", () => {
  it("keeps the message, with branch and repo names intact", async () => {
    const error =
      'Branch "scuttle/stop-duplicate-worker-dispatches-8ec9b5" of github.com/acme/widgets already exists.';

    expect(await readRemoteReason(Response.json({ error }, { status: 400 }))).toBe(error);
  });

  it("drops stack traces, paths and credentials", () => {
    const reason = cleanRemoteReason(
      [
        'Could not open "/home/sam/code/widgets" or C:\\Users\\Sam Lee\\widgets: token=abc123',
        "fetching https://sam:hunter2@github.com/acme/widgets with Bearer abcdefgh12345678",
        "    at open (/srv/scuttle/server.mjs:10:4)",
        "    at main (/srv/scuttle/server.mjs:20:4)",
      ].join("\n"),
    );

    expect(reason).toBe(
      'Could not open "[path]" or [path]: token=[redacted] fetching https://github.com/acme/widgets with [redacted]',
    );
  });

  it("ignores server errors and bodies that are not a Scuttle error", async () => {
    expect(await readRemoteReason(Response.json({ error: "boom" }, { status: 500 }))).toBeNull();
    expect(await readRemoteReason(new Response("<html>", { status: 400 }))).toBeNull();
    expect(await readRemoteReason(new Response(null, { status: 404 }))).toBeNull();
  });
});
