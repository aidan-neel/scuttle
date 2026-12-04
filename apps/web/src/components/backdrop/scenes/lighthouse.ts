import { SCENE_KIT } from "@/components/backdrop/scenes/kit";
import type { BackdropScene } from "@/components/backdrop/scenes/kit";

export const LIGHTHOUSE_POINT: BackdropScene = {
  id: "lighthouse-point",
  name: "Lighthouse Point",
  charset: "halftone",
  speed: 1,
  stillTime: 9,
  field: `${SCENE_KIT}
const float LH_SEA = 0.27;

float lh_cliff(float x) {
  float rise = smoothstep(0.12, 0.26, x);
  float bumps = (sk_fbm(vec2(x * 7.0 + u_seed * 0.1, 3.0)) - 0.5) * 0.05;
  return mix(LH_SEA - 0.03, 0.42, rise) + bumps * rise;
}

vec3 field(vec2 uv, float aspect, float t) {
  vec2 p = vec2((uv.x - 0.5) * aspect, uv.y);
  float lx = 0.5;
  float ground = lh_cliff(lx);
  float towerTop = ground + 0.19;
  vec2 lamp = vec2(lx, towerTop + 0.018);

  float glow = smoothstep(0.62, LH_SEA, p.y) * 0.16;
  float stars = sk_stars(p, t, 0.13) * smoothstep(0.42, 0.75, p.y);
  vec3 color = vec3(glow + stars * 0.85, 0.45 + glow * 2.0 + stars * 0.4, glow * 0.6);

  float sweep = t * 0.55 + u_seed;
  float facing = cos(sweep);
  vec2 beamDir = normalize(vec2(-1.0, 0.3 + 0.08 * sin(sweep * 0.5)));
  vec2 toPixel = p - lamp;
  float along = dot(toPixel, beamDir);
  float spread = abs(dot(toPixel, vec2(-beamDir.y, beamDir.x)));
  float cone = smoothstep(0.02 + along * 0.13, 0.0, spread) * step(0.0, along) * exp(-along * 0.9);
  float beam = cone * (0.35 + 0.65 * smoothstep(-0.2, 0.9, facing)) * 0.6;
  color += vec3(beam, beam * 0.6, beam * 1.2);

  if (p.y < LH_SEA) {
    float dist = LH_SEA - p.y;
    float swell = sin(1.0 / (dist + 0.02) * 1.6 - t * 0.7 + sk_noise(vec2(p.x * 5.0, p.y * 30.0)) * 2.5);
    float crest = pow(0.5 + 0.5 * swell, 5.0) * 0.36;
    float path = exp(-abs(p.x - lx) * (14.0 + dist * 40.0)) * (0.6 + 0.4 * sin(p.y * 300.0 + t * 2.0));
    color = vec3(0.04 + crest * 0.8 + path * 0.5, 0.3 + crest + path * 0.4, path * 0.9);
  }

  float cliff = lh_cliff(p.x);
  if (p.y < cliff && p.y > LH_SEA - 0.025) {
    float strata = sk_fbm(vec2(p.x * 14.0, p.y * 40.0));
    float face = smoothstep(0.02, 0.0, cliff - p.y);
    color = vec3(0.42 + strata * 0.3 + face * 0.25, 0.15 + strata * 0.3 + face * 0.4, 0.0);
    float surf = exp(-(p.y - LH_SEA + 0.01) * 60.0) * step(LH_SEA - 0.03, p.y) * (0.5 + 0.5 * sin(p.x * 90.0 - t * 1.5));
    color.x += surf * 0.4;
  }

  float h = (p.y - ground) / (towerTop - ground);
  float halfWidth = mix(0.022, 0.015, clamp(h, 0.0, 1.0));
  if (h >= 0.0 && h <= 1.0 && abs(p.x - lx) < halfWidth) {
    float stripe = step(0.5, fract(h * 4.0));
    float side = smoothstep(halfWidth, -halfWidth, p.x - lx);
    color = vec3(0.3 + stripe * 0.32 + side * 0.18, 0.4 + stripe * 0.4 + side * 0.2, 0.0);
  }
  float gallery = step(abs(p.y - towerTop), 0.004) * step(abs(p.x - lx), 0.026);
  float lampRoom = step(abs(p.y - lamp.y), 0.014) * step(abs(p.x - lx), 0.013);
  float roof = step(towerTop + 0.032, p.y) * step(abs(p.x - lx), 0.022 - (p.y - towerTop - 0.032) * 0.9) * step(p.y, towerTop + 0.056);
  float halo = exp(-length(p - lamp) * 22.0) * 0.5;
  color = sk_over(color, vec3(0.62, 0.9, 0.0), gallery + roof);
  color = sk_over(color, vec3(0.95, 1.0, 1.0), lampRoom);
  color += vec3(halo, halo * 0.5, halo * 1.4);

  color.x *= sk_calm(uv, aspect);
  return color;
}
`,
};
