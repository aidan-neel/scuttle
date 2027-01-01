import { describe, expect, it } from "bun:test";
import { guardRequest, type HostRules, parseAllowedHosts } from "../../src/auth/requestGuard.ts";

const LOOPBACK: HostRules = { boundHost: "127.0.0.1", machineName: "Workstation", extraHosts: [] };
const LAN: HostRules = { ...LOOPBACK, boundHost: "0.0.0.0" };

const verdict = (
  headers: Record<string, string>,
  rules: HostRules = LOOPBACK,
  path = "/api/threads",
  method = "GET",
) =>
  guardRequest(
    new Request(`http://127.0.0.1:4310${path}`, {
      method,
      headers: { host: "127.0.0.1:4310", ...headers },
    }),
    rules,
  ).kind;

describe("host allowlist", () => {
  it("accepts every loopback name on any port", () => {
    for (const host of [
      "127.0.0.1:4310",
      "localhost:4310",
      "LOCALHOST",
      "127.0.0.2:9",
      "[::1]:4310",
    ])
      expect([host, verdict({ host })]).toEqual([host, "pass"]);
  });

  it("rejects a rebound name, even one that looks local", () => {
    for (const host of [
      "evil.example:4310",
      "localhost.evil.example:4310",
      "127.0.0.1.nip.io:4310",
      "evil.example@127.0.0.1:4310",
      "127.0.0.1:4310/evil.example",
      "",
    ])
      expect([host, verdict({ host })]).toEqual([host, "reject"]);
  });

  it("rejects other addresses and the machine name while bound to loopback", () => {
    for (const host of ["192.168.1.20:4310", "0.0.0.0:4310", "workstation:4310"])
      expect([host, verdict({ host })]).toEqual([host, "reject"]);
  });

  it("accepts addresses and the machine name once bound to the network, but no other name", () => {
    for (const host of [
      "192.168.1.20:4310",
      "[fd7a::1]:4310",
      "workstation:4310",
      "WORKSTATION.local:4310",
    ])
      expect([host, verdict({ host }, LAN)]).toEqual([host, "pass"]);
    expect(verdict({ host: "evil.example:4310" }, LAN)).toBe("reject");
  });

  it("accepts the hosts the user named", () => {
    const extraHosts = parseAllowedHosts(" box.tail1.ts.net , https://Scuttle.Example/path, ,a/b");
    expect(extraHosts).toEqual(["box.tail1.ts.net", "scuttle.example"]);

    const rules = { ...LOOPBACK, extraHosts };
    expect(verdict({ host: "box.tail1.ts.net" }, rules)).toBe("pass");
    expect(verdict({ host: "scuttle.example" }, rules)).toBe("pass");
    expect(verdict({ host: "other.ts.net" }, rules)).toBe("reject");
  });
});

describe("origin check", () => {
  it("accepts a client without an origin and the server's own page", () => {
    expect(verdict({})).toBe("pass");
    expect(verdict({ origin: "http://127.0.0.1:4310" })).toBe("pass");
    expect(verdict({ origin: "http://127.0.0.1:4310" }, LOOPBACK, "/api/threads", "POST")).toBe(
      "pass",
    );
  });

  it("rejects other sites, other local ports and opaque origins", () => {
    for (const origin of [
      "https://evil.example",
      "http://localhost:5173",
      "http://127.0.0.1:3000",
      "http://localhost:4310",
      "null",
      "file://",
    ])
      expect([origin, verdict({ origin })]).toEqual([origin, "reject"]);
  });

  it("accepts a named host behind a proxy that ends TLS", () => {
    const rules = { ...LOOPBACK, extraHosts: ["box.ts.net"] };
    expect(verdict({ host: "box.ts.net", origin: "https://box.ts.net" }, rules)).toBe("pass");
    expect(verdict({ origin: "https://box.ts.net" }, rules)).toBe("pass");
  });
});

describe("fetch metadata", () => {
  it("rejects a cross-site subresource that sends no origin", () => {
    for (const site of ["cross-site", "same-site"])
      expect(verdict({ "sec-fetch-site": site, "sec-fetch-mode": "no-cors" })).toBe("reject");
    for (const site of ["same-origin", "none"])
      expect(verdict({ "sec-fetch-site": site })).toBe("pass");
  });

  it("lets a link open the app, but not an API route or a frame", () => {
    const link = {
      "sec-fetch-site": "cross-site",
      "sec-fetch-mode": "navigate",
      "sec-fetch-dest": "document",
    };
    expect(verdict(link, LOOPBACK, "/")).toBe("pass");
    expect(verdict(link, LOOPBACK, "/api/threads")).toBe("reject");
    expect(verdict(link, LOOPBACK, "/", "POST")).toBe("reject");
    expect(verdict({ ...link, "sec-fetch-dest": "iframe" }, LOOPBACK, "/")).toBe("reject");
  });
});
