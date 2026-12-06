import { describe, expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import { clientAddress, parseForwardedHop, rateLimitKey } from "../src/http/context.ts";
import { makeRateLimiter } from "../src/RateLimiter.ts";
import { renderPrometheus } from "../src/services/MetricsService.ts";
import { bucketIndex } from "../src/services/TelemetryService.ts";

describe("renderPrometheus", () => {
  test("escapes backslashes, quotes, and newlines in label values", () => {
    const text = renderPrometheus([
      {
        name: "scuttle_turns_total",
        help: "Turns.",
        type: "counter",
        samples: [{ name: "scuttle_turns_total", labels: { model: 'a\\b"c\nd' }, value: 2 }],
      },
    ]);

    expect(text).toBe(
      '# HELP scuttle_turns_total Turns.\n# TYPE scuttle_turns_total counter\nscuttle_turns_total{model="a\\\\b\\"c\\nd"} 2\n',
    );
  });
});

describe("bucketIndex", () => {
  test("puts a duration on a bucket bound into that bucket, and anything past the last into +Inf", () => {
    expect(bucketIndex(0)).toBe(0);
    expect(bucketIndex(1000)).toBe(0);
    expect(bucketIndex(1001)).toBe(1);
    expect(bucketIndex(1_800_000)).toBe(8);
    expect(bucketIndex(1_800_001)).toBe(9);
  });
});

describe("clientAddress", () => {
  const request = (headers: Record<string, string>) =>
    new Request("http://cloud.test/", { headers });

  test("uses the socket address and marks loopback as local when nothing forwarded the request", () => {
    expect(clientAddress(request({}), "127.0.0.1", false)).toEqual({
      clientIp: "127.0.0.1",
      isLocal: true,
      proxied: false,
    });
  });

  test("takes the last forwarded hop behind a trusted proxy and never treats it as local", () => {
    const forwarded = request({ "X-Forwarded-For": "127.0.0.1, 198.51.100.7" });

    expect(clientAddress(forwarded, "127.0.0.1", true)).toEqual({
      clientIp: "198.51.100.7",
      isLocal: false,
      proxied: true,
    });
  });

  test("ignores forwarded addresses without a trusted proxy but still refuses to call the request local", () => {
    const forwarded = request({ "X-Forwarded-For": "127.0.0.1" });

    expect(clientAddress(forwarded, "127.0.0.1", false)).toEqual({
      clientIp: "127.0.0.1",
      isLocal: false,
      proxied: true,
    });
  });

  test("keys IPv6 clients by their /64 behind a trusted proxy that appends [v6]:port", () => {
    const forwarded = request({ "X-Forwarded-For": "198.51.100.7, [2001:db8:a:b:1::9]:51234" });

    expect(clientAddress(forwarded, "127.0.0.1", true).clientIp).toBe("2001:db8:a:b::/64");
  });
});

describe("parseForwardedHop", () => {
  test.each([
    ["203.0.113.9", "203.0.113.9"],
    [" 203.0.113.9:4711 ", "203.0.113.9"],
    ["2001:db8::1", "2001:db8::1"],
    ["[2001:db8::1]", "2001:db8::1"],
    ["[2001:db8::1]:443", "2001:db8::1"],
  ])("reads the address out of %p", (hop, expected) => {
    expect(parseForwardedHop(hop)).toBe(expected);
  });

  test.each(["", "unknown", "example.test:80", "[203.0.113.9]:80", "203.0.113.9:port"])(
    "rejects %p",
    (hop) => {
      expect(parseForwardedHop(hop)).toBeNull();
    },
  );
});

describe("rateLimitKey", () => {
  test("shares one key across a /64 and separates neighbouring /64s", () => {
    expect(rateLimitKey("2001:db8:a:b:1:2:3:4")).toBe("2001:db8:a:b::/64");
    expect(rateLimitKey("2001:0db8:000a:000b::ffff")).toBe("2001:db8:a:b::/64");
    expect(rateLimitKey("2001:db8:a:c::1")).toBe("2001:db8:a:c::/64");
    expect(rateLimitKey("::1")).toBe("0:0:0:0::/64");
    expect(rateLimitKey("fe80::1%eth0")).toBe("fe80:0:0:0::/64");
  });

  test("leaves IPv4 alone and unmaps IPv4-mapped IPv6 addresses", () => {
    expect(rateLimitKey("203.0.113.9")).toBe("203.0.113.9");
    expect(rateLimitKey("::ffff:203.0.113.9")).toBe("203.0.113.9");
    expect(rateLimitKey("::FFFF:198.51.100.7")).toBe("198.51.100.7");
    expect(rateLimitKey("::ffff:cb00:7109")).toBe("203.0.113.9");
  });
});

describe("makeRateLimiter", () => {
  const take = (limiter: ReturnType<typeof makeRateLimiter>, key: string) =>
    Effect.runSync(limiter.take("pairStart", key));

  const exhaust = (limiter: ReturnType<typeof makeRateLimiter>, key: string) => {
    for (let hit = 0; hit < 10; hit += 1) take(limiter, key);
  };

  test("evicts the oldest key once a bucket holds its maximum", () => {
    const limiter = makeRateLimiter(() => 0, 2);
    exhaust(limiter, "a");

    take(limiter, "b");
    take(limiter, "c");

    expect(take(limiter, "a")).toBe(true);
  });

  test("never evicts for keys in another bucket or for read-only checks", () => {
    const limiter = makeRateLimiter(() => 0, 2);
    exhaust(limiter, "a");

    Effect.runSync(limiter.take("telemetry", "x"));
    Effect.runSync(limiter.take("telemetry", "y"));
    Effect.runSync(limiter.isExhausted("pairStart", "x"));
    Effect.runSync(limiter.isExhausted("pairStart", "y"));

    expect(take(limiter, "a")).toBe(false);
  });

  test("keeps a key that was refreshed after its window ended over older ones", () => {
    let now = 0;
    const limiter = makeRateLimiter(() => now, 2);
    take(limiter, "a");
    take(limiter, "b");
    now = 60_000;
    exhaust(limiter, "a");

    take(limiter, "c");

    expect(take(limiter, "a")).toBe(false);
  });
});
