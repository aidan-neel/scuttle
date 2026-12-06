import { describe, expect, test } from "bun:test";
import { clientAddress } from "../src/http/context.ts";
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
    });
  });

  test("takes the last forwarded hop behind a trusted proxy and never treats it as local", () => {
    const forwarded = request({ "X-Forwarded-For": "127.0.0.1, 198.51.100.7" });

    expect(clientAddress(forwarded, "127.0.0.1", true)).toEqual({
      clientIp: "198.51.100.7",
      isLocal: false,
    });
  });

  test("ignores forwarded addresses without a trusted proxy but still refuses to call the request local", () => {
    const forwarded = request({ "X-Forwarded-For": "127.0.0.1" });

    expect(clientAddress(forwarded, "127.0.0.1", false)).toEqual({
      clientIp: "127.0.0.1",
      isLocal: false,
    });
  });
});
