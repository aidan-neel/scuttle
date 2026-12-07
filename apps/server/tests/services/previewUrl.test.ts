import { describe, expect, it } from "bun:test";
import { normalizePreviewUrlResult } from "../../src/services/browser/previewDomHelpers.ts";

const resolve = (input: Parameters<typeof normalizePreviewUrlResult>[0]) =>
  normalizePreviewUrlResult(input, true);

describe("preview URL normalization", () => {
  it.each([
    [{ url: "localhost:3000" }, "http://localhost:3000/"],
    [{ url: "localhost:5173/settings?tab=1" }, "http://localhost:5173/settings?tab=1"],
    [{ url: "127.0.0.1:8080" }, "http://127.0.0.1:8080/"],
    [{ url: "http://localhost:3000/app" }, "http://localhost:3000/app"],
    [{ port: 5173, path: "settings" }, "http://127.0.0.1:5173/settings"],
    [{ url: "https://github.com/org/repo" }, "https://github.com/org/repo"],
    [{ url: "github.com/org/repo" }, "https://github.com/org/repo"],
    [{ url: "docs.example.com" }, "https://docs.example.com/"],
    [{ url: "staging.example.com:8443/health" }, "https://staging.example.com:8443/health"],
    [{ url: "data:text/html,<p>hi</p>" }, "data:text/html,<p>hi</p>"],
  ])("resolves %o to %s", (input, url) => {
    expect(resolve(input)).toEqual({ ok: true, url });
  });

  it.each([
    [{ url: "ftp://example.com" }, "Unsupported preview URL protocol: ftp:"],
    [{ url: "javascript:alert(1)" }, "Unsupported preview URL protocol: javascript:"],
    [{ port: 70000 }, "Invalid preview port: 70000."],
    [{}, "Preview navigation requires either 'url' or 'port'."],
  ])("rejects %o with a clear reason", (input, detail) => {
    expect(resolve(input)).toEqual({ ok: false, detail });
  });
});
