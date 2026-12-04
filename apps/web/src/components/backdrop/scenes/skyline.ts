import { SCENE_KIT } from "@/components/backdrop/scenes/kit";
import type { BackdropScene } from "@/components/backdrop/scenes/kit";

export const NIGHT_SKYLINE: BackdropScene = {
  id: "night-skyline",
  name: "Night Skyline",
  charset: "ascii",
  speed: 1,
  stillTime: 40,
  field: `${SCENE_KIT}
const float NS_QUAY = 0.16;

vec3 ns_layer(vec2 p, vec2 cell, float t, float layer) {
  float width = mix(0.05, 0.09, layer);
  float lot = floor(p.x / width);
  float pick = sk_hash(vec2(lot, layer * 13.0 + u_seed));
  float height = NS_QUAY + mix(0.05, 0.1, layer) + pow(pick, 1.6) * mix(0.16, 0.27, layer);
  float local = fract(p.x / width);
  float inset = mix(0.08, 0.14, sk_hash(vec2(lot, 3.0 + layer)));
  float setback = step(0.62, pick) * 0.04;
  float upper = step(height - setback, p.y) * step(p.y, height) * step(0.18 + inset, local) * step(local, 0.82 - inset);
  float lower = step(p.y, height - setback) * step(inset, local) * step(local, 1.0 - inset);
  float spire = step(0.8, pick) * step(abs(local - 0.5), 0.02) * step(p.y, height + 0.07);
  float inside = step(NS_QUAY, p.y) * max(max(upper, lower), spire);
  if (inside < 0.5) {
    return vec3(-1.0);
  }

  float edge = 1.0 - smoothstep(0.0, 0.05, min(local - inset, 1.0 - inset - local));
  float isWindow = step(0.5, mod(cell.x, 2.0)) * step(0.5, mod(cell.y, 2.0)) * (1.0 - spire);
  float shift = floor(t * 0.04 + sk_hash(cell) * 9.0);
  float lit = step(mix(0.72, 0.6, layer), sk_hash(cell + shift + u_seed)) * isWindow;
  float beacon = spire * step(height + 0.06, p.y) * step(0.5, fract(t * 0.5 + pick));
  float facade = mix(0.36, 0.48, layer) + edge * 0.2;
  float tone = mix(facade, 0.05, isWindow) + lit * 0.72 + beacon * 0.6;
  return vec3(tone, mix(0.55, 0.3, layer) + edge * 0.3 + lit * 0.5, lit * 0.9 + beacon);
}

vec3 ns_city(vec2 p, vec2 cell, float t) {
  float haze = exp(-(p.y - NS_QUAY) * 7.0) * 0.16;
  vec2 moon = vec2(-0.4, 0.8);
  float moonDist = length(p - moon);
  float crescent = smoothstep(0.075, 0.069, moonDist) * smoothstep(0.06, 0.066, length(p - moon - vec2(0.03, 0.018)));
  float stars = sk_stars(p, t, 0.08) * smoothstep(0.45, 0.75, p.y);
  vec3 color = vec3(haze + stars * 0.8 + crescent * 0.7, 0.55 + haze + stars * 0.4, haze * 0.8);

  vec3 far = ns_layer(p + vec2(0.31, 0.0), cell, t, 0.0);
  if (far.x >= 0.0) {
    color = far;
  }
  vec3 near = ns_layer(p, cell, t, 1.0);
  if (near.x >= 0.0) {
    color = near;
  }
  return color;
}

vec3 field(vec2 uv, float aspect, float t) {
  vec2 p = vec2((uv.x - 0.5) * aspect, uv.y);
  vec2 cell = floor(uv * u_grid);
  vec3 color = ns_city(p, cell, t);

  if (p.y < NS_QUAY) {
    float depth = NS_QUAY - p.y;
    float wobble = (sk_noise(vec2(p.y * 90.0 - t * 0.8, p.x * 3.0)) - 0.5) * 0.02;
    vec2 mirror = vec2(p.x + wobble, NS_QUAY + depth * 1.3);
    vec3 reflected = ns_city(mirror, floor(vec2(mirror.x / aspect + 0.5, mirror.y) * u_grid), t);
    float ripple = pow(0.5 + 0.5 * sin(p.y * 600.0 / (0.3 + depth * 8.0) + t * 0.8), 4.0);
    color = vec3(reflected.x * (0.3 + ripple * 0.3) + 0.03, reflected.y * 0.8, reflected.z * 0.7);
  }
  float quay = exp(-abs(p.y - NS_QUAY) * 400.0) * 0.4;
  color.x += quay;

  color.x *= sk_calm(uv, aspect);
  return color;
}
`,
};
