import { SCENE_KIT } from "@/components/backdrop/scenes/kit";
import type { BackdropScene } from "@/components/backdrop/scenes/kit";

export const RINGED_PLANET: BackdropScene = {
  id: "ringed-planet",
  name: "Ringed Planet",
  charset: "ascii",
  speed: 1,
  stillTime: 30,
  field: `${SCENE_KIT}
vec3 rp_ring(vec2 q, float radius, float t) {
  float tilt = -0.32;
  vec2 r = mat2(cos(tilt), sin(tilt), -sin(tilt), cos(tilt)) * q;
  float e = length(vec2(r.x, r.y / 0.24)) / radius;
  float inBand = smoothstep(1.28, 1.32, e) * smoothstep(2.2, 2.12, e);
  float gap = smoothstep(0.015, 0.04, abs(e - 1.78));
  float grooves = 0.55 + 0.45 * sin(e * 95.0 + sk_noise(vec2(e * 30.0, t * 0.05)) * 2.0);
  float tone = inBand * gap * (0.3 + grooves * 0.32);
  return vec3(tone, step(0.0, r.y), inBand * gap * (0.25 + grooves * 0.75));
}

vec3 field(vec2 uv, float aspect, float t) {
  vec2 p = vec2((uv.x - 0.5) * aspect, uv.y);
  vec2 center = vec2(-0.4, 0.08);
  float radius = 0.3;
  vec2 q = p - center;

  float nebula = smoothstep(0.6, 0.9, sk_fbm(p * 2.4 + vec2(t * 0.008, u_seed * 0.1)));
  nebula *= smoothstep(0.2, 0.9, uv.y + p.x * 0.35);
  float stars = sk_stars(p, t, 0.12);
  float haze = sk_fbm(p * 1.2 + vec2(u_seed * 0.07, t * 0.004));
  float space = 0.6 + haze * 1.1 + nebula * 2.4;
  vec3 color = vec3(0.06 + nebula * 0.34 + stars * 0.9, sk_stop(space + stars * 3.0), 0.0);

  vec2 moon = vec2(0.44, 0.78);
  float moonDist = length(p - moon);
  float moonLit = smoothstep(0.034, 0.03, moonDist) * smoothstep(-0.01, 0.02, dot(p - moon, vec2(0.8, 0.6)) + 0.012);
  color = sk_over(color, vec3(0.7, sk_stop(6.5), 0.0), moonLit);

  vec3 ring = rp_ring(q, radius, t);
  float behind = ring.y;
  color = sk_over(color, vec3(ring.x, sk_stop(2.6 + ring.z * 2.6), 0.0), step(0.01, ring.z) * behind);

  float d = length(q) / radius;
  float atmosphere = exp(-max(d - 1.0, 0.0) * 22.0) * step(1.0, d) * 0.3;
  color.x += atmosphere;
  color.y = max(color.y, sk_stop(atmosphere * 10.0));
  if (d < 1.0) {
    vec3 normal = vec3(q / radius, sqrt(1.0 - d * d));
    float light = max(dot(normal, normalize(vec3(0.7, 0.55, 0.45))), 0.0);
    float lat = q.y / radius + (sk_noise(q * vec2(4.0, 16.0) + vec2(t * 0.02, 0.0)) - 0.5) * 0.08;
    float bands = 0.5 + 0.5 * sin(lat * 24.0 + u_seed);
    float storm = exp(-length((q - vec2(0.09, 0.05)) * vec2(1.0, 2.2)) * 40.0);
    float tone = 0.06 + light * (0.5 + bands * 0.24) + storm * light * 0.3 + pow(d, 8.0) * 0.12;
    color = vec3(tone, sk_stop(1.3 + light * (3.6 + bands * 1.4)), storm * 0.7);
  }
  color = sk_over(color, vec3(ring.x, sk_stop(3.4 + ring.z * 3.4), 0.0), step(0.01, ring.z) * (1.0 - behind));

  return color;
}
`,
  palette: {
    dark: {
      ramp: [
        "#05050d",
        "#120f2e",
        "#2b1f58",
        "#682e6c",
        "#b4523a",
        "#e08a69",
        "#f1bf6b",
        "#fff0d0",
      ],
      accent: "#ff8f6b",
      wash: 0.9,
      lift: 1.1,
      calm: 0.4,
    },
    light: {
      ramp: [
        "#17123a",
        "#6a5fae",
        "#9184c6",
        "#c08ec0",
        "#cf6442",
        "#e89c7b",
        "#f0c47a",
        "#fff5de",
      ],
      accent: "#e0602f",
      wash: 0.72,
      lift: 1.1,
      calm: 3.0,
    },
  },
};
