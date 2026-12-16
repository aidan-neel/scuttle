import { describe, expect, it } from "bun:test";
import { reachabilityGuard } from "../../src/services/environment/remote/reachabilityGuard.ts";

describe("direct reachability", () => {
  it.each([
    "127.0.0.1",
    "127.1",
    "[::1]",
    "0.0.0.0",
    "[::]",
    "169.254.169.254",
    "[fe80::1]",
    "224.0.0.1",
    "[ff00::1]",
    "[fc00::1]",
    "[::ffff:127.0.0.1]",
    "[::ffff:169.254.169.254]",
    "[::ffff:10.0.0.1]",
    "8.8.8.8",
    "[2001:db8::1]",
    "100.63.255.255",
    "100.128.0.1",
    "172.15.1.1",
    "172.32.0.1",
    "192.169.0.1",
  ])("rejects %s without consulting DNS", async (host) => {
    let queried = false;
    const allowed = await reachabilityGuard(`https://${host}`, async () => {
      queried = true;
      return ["10.1.1.1"];
    });

    expect(allowed).toBeFalse();
    expect(queried).toBeFalse();
  });

  it.each([
    "ftp://10.0.0.1",
    "http://host.test",
    "https://user:p@10.0.0.1",
    "http://@10.0.0.1",
    " http://10.1.2.3",
    "http://10.1.2.3/\n",
    "http://10.1.2.3/\u0000",
    "http://10.1.2.3\\evil",
    "https://10.0.0.1/" + "a".repeat(300),
    "https://[",
    "http://10.0.0.1?x=1",
    "http://10.0.0.1/#bad",
  ])("rejects malformed or unsafe bases case %#", async (url) => {
    expect(await reachabilityGuard(url, async () => ["10.0.0.1"])).toBeFalse();
  });

  it.each([
    "10.0.0.1",
    "192.168.0.1",
    "172.16.0.1",
    "172.31.255.255",
    "100.64.0.1",
    "100.127.255.254",
  ])("allows private literal %s", async (host) => {
    expect(await reachabilityGuard(`http://${host}:4310`)).toBeTrue();
    expect(await reachabilityGuard(`https://${host}/scuttle`)).toBeTrue();
  });

  it("requires a nonempty, entirely private DNS answer over HTTPS", async () => {
    const url = "https://host.test:443";
    for (const addresses of [
      [],
      ["::1"],
      ["8.8.8.8"],
      ["10.0.0.1", "169.254.169.254"],
      ["10.bad"],
    ]) {
      expect(await reachabilityGuard(url, async () => addresses)).toBeFalse();
    }

    expect(
      await reachabilityGuard(url, async () => {
        throw new Error("DNS failed");
      }),
    ).toBeFalse();
    expect(
      await reachabilityGuard(url, async (host) =>
        host === "host.test" ? ["192.168.1.1", "100.75.0.1"] : [],
      ),
    ).toBeTrue();
  });
});
