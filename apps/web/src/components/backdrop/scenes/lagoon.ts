import { SCENE_KIT } from "@/components/backdrop/scenes/kit";
import type { BackdropScene } from "@/components/backdrop/scenes/kit";

export const GLACIER_LAGOON: BackdropScene = {
  id: "glacier-lagoon",
  name: "Glacier Lagoon",
  charset: "ascii",
  speed: 1,
  stillTime: 26,
  field: `${SCENE_KIT}
const float LG_SHORE = 0.2;

float lg_crest(float x) {
  float broad = sk_fbm(vec2(x * 1.3 + u_seed * 0.21, 2.0));
  float sharp = 1.0 - abs(sk_noise(vec2(x * 4.2 + u_seed * 0.13, 6.0)) * 2.0 - 1.0);
  return LG_SHORE + 0.02 + broad * 0.16 + pow(sharp, 3.0) * 0.16;
}

vec3 lg_land(vec2 p, float t) {
  float crest = lg_crest(p.x);
  float below = crest - p.y;
  if (below < 0.0) {
    float curtain = 0.66 + 0.07 * sin(p.x * 2.1 + t * 0.1) + (sk_fbm(vec2(p.x * 1.2 - t * 0.02, 1.0)) - 0.5) * 0.18;
    float dy = p.y - curtain;
    float sway = sk_noise(vec2(p.x * 1.6, t * 0.1)) * 4.0;
    float rays = 0.35 + 0.65 * pow(sk_noise(vec2(p.x * 28.0 + sway, t * 0.18)), 1.5);
    float folds = sk_fbm(vec2(p.x * 2.4 - t * 0.02, p.y * 1.4));
    float aurora = smoothstep(-0.025, 0.0, dy) * exp(-max(dy, 0.0) * 6.5) * rays * (0.6 + folds * 0.4) * 0.5;
    float stars = sk_stars(p, t, 0.1) * smoothstep(0.42, 0.7, p.y);
    float sky = mix(1.0, 2.4, smoothstep(0.98, LG_SHORE + 0.1, p.y)) + aurora * 6.5;
    return vec3(0.06 + aurora + stars * 0.85, sk_stop(sky + stars * 2.0), aurora * rays * 0.6);
  }

  float snowLine = crest - 0.05 - 0.04 * sk_noise(vec2(p.x * 12.0, 3.0));
  float snow = smoothstep(snowLine - 0.01, snowLine + 0.01, p.y);
  float slope = lg_crest(p.x + 0.01) - lg_crest(p.x - 0.01);
  float lit = smoothstep(-0.004, 0.006, slope);
  float streaks = sk_noise(vec2(p.x * 40.0, p.y * 4.0));
  float tongueCenter = -0.18 + (p.y - LG_SHORE) * 0.8;
  float tongue = smoothstep(0.09, 0.05, abs(p.x - tongueCenter)) * smoothstep(LG_SHORE + 0.16, LG_SHORE, p.y);
  float crevasse = 0.5 + 0.5 * sin(p.y * 260.0 + sin(p.x * 30.0) * 2.0);
  float rock = 0.16 + lit * 0.18 + streaks * 0.12;
  float ice = 0.42 + lit * 0.18 + crevasse * 0.12;
  float tone = mix(rock, ice, max(snow, tongue)) + exp(-below * 160.0) * 0.3;
  float shade = mix(0.2 + lit * 1.1 + streaks * 0.5, 4.9 + lit * 1.4 + crevasse * 0.4, max(snow, tongue));
  return vec3(tone, sk_stop(shade), 0.0);
}

vec3 field(vec2 uv, float aspect, float t) {
  vec2 p = vec2((uv.x - 0.5) * aspect, uv.y);
  vec3 color = lg_land(p, t);

  if (p.y < LG_SHORE) {
    float depth = LG_SHORE - p.y;
    float wobble = sin(p.y * 320.0 + t * 1.4) * 0.004 + (sk_noise(vec2(p.x * 8.0, p.y * 60.0 - t * 0.6)) - 0.5) * 0.01;
    vec3 mirror = lg_land(vec2(p.x + wobble, LG_SHORE + depth * 1.15), t);
    float ripples = pow(0.5 + 0.5 * sin(p.y * 520.0 / (0.25 + depth * 6.0) - t * 0.9 + sk_noise(p * vec2(6.0, 40.0)) * 5.0), 6.0);
    float fade = 1.0 - smoothstep(0.0, LG_SHORE, depth) * 0.45;
    color = vec3(mirror.x * 0.42 * fade + ripples * 0.2 + 0.08, mirror.y * mix(0.78, 0.45, depth / LG_SHORE) + ripples * 0.12, mirror.z * 0.6);
  }

  for (int i = 0; i < 7; i++) {
    float k = float(i);
    float near = sk_hash(vec2(k, u_seed + 4.0));
    float base = mix(LG_SHORE - 0.02, 0.03, near);
    float scale = mix(0.45, 1.5, near);
    float center = (sk_hash(vec2(k + 7.0, u_seed)) - 0.5) * 1.5 * aspect;
    float width = (0.04 + 0.05 * sk_hash(vec2(k, 2.0))) * scale;
    float dx = (p.x - center) / width;
    if (abs(dx) > 1.0) {
      continue;
    }
    float jag = (sk_noise(vec2(dx * 5.0 + k * 3.0, k)) - 0.5) * 0.25;
    float height = width * (0.55 + 0.4 * sk_hash(vec2(k, 5.0)));
    float top = base + height * max(1.0 - pow(abs(dx + 0.15), 1.7) + jag, 0.0);
    float lit = smoothstep(0.3, -0.4, dx);
    if (p.y >= base && p.y <= top) {
      color = vec3(0.4 + lit * 0.34 + exp(-(top - p.y) * 200.0) * 0.2, sk_stop(4.6 + lit * 2.2), 0.0);
    } else if (p.y < base && p.y > base - (top - base) * 0.8) {
      float shimmer = 0.6 + 0.4 * sin(p.y * 400.0 + t * 1.6);
      color = vec3(color.x + (0.2 + lit * 0.12) * shimmer, sk_stop(3.8 + shimmer * 1.2), 0.0);
    }
  }

  return color;
}
`,
  palette: {
    dark: {
      ramp: [
        "#050d1c",
        "#0c2550",
        "#2a4670",
        "#11686f",
        "#1fb489",
        "#58d0e4",
        "#b2ebf5",
        "#effcff",
      ],
      accent: "#7dffb6",
      wash: 0.9,
      lift: 1.1,
      calm: 0.5,
    },
    light: {
      ramp: [
        "#0b2448",
        "#3b6aa6",
        "#7a9cc4",
        "#3aa0a2",
        "#56c9a0",
        "#86d8e8",
        "#c4ecf4",
        "#f0fbff",
      ],
      accent: "#0f9e76",
      wash: 0.7,
      lift: 1.2,
      calm: 7.0,
    },
  },
};
