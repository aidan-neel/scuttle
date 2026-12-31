import { expect, test } from "bun:test";
import { parseReadyUrl } from "../desktop-verify-shared.ts";

test("reads the server URL from a ready line whose token the shell redacted", () => {
  const line =
    'SCUTTLE_SERVER_READY {"url":"http://127.0.0.1:4321","token":"[redacted]","version":"1.0.0"}';

  expect(parseReadyUrl(line)).toBe("http://127.0.0.1:4321");
});

test("ignores other log lines", () => {
  expect(parseReadyUrl("Listening on http://127.0.0.1:4321")).toBeNull();
});
