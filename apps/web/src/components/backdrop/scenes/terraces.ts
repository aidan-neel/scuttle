import { SCENE_KIT } from "@/components/backdrop/scenes/kit";
import type { BackdropScene } from "@/components/backdrop/scenes/kit";

export const TERRACED_HILLS: BackdropScene = {
  id: "terraced-hills",
  name: "Terraced Hills",
  charset: "halftone",
  speed: 1,
  stillTime: 12,
  field: `${SCENE_KIT}
float th_crest(float x, float depth) {
  float swell = sk_fbm(vec2(x * mix(1.5, 0.6, depth) + u_seed * 0.17, depth * 5.0 + 1.0));
  return mix(0.32, 0.04, depth) + mix(0.08, 0.26, depth) * swell;
}

vec3 field(vec2 uv, float aspect, float t) {
  vec2 p = vec2((uv.x - 0.5) * aspect, uv.y);
  vec2 sun = vec2(-0.44, 0.7);
  vec2 toSun = p - sun;
  float r = length(toSun);
  float rays = pow(0.5 + 0.5 * sin(atan(toSun.y, toSun.x) * 22.0 + t * 0.03), 6.0) * exp(-r * 5.0) * 0.3;
  float disc = smoothstep(0.06, 0.054, r);
  float corona = exp(-r * 9.0) * 0.35;
  float cloud = sk_fbm(vec2(p.x * 1.8 - t * 0.01, p.y * 5.0 + u_seed * 0.1));
  float puffs = smoothstep(0.55, 0.78, cloud) * smoothstep(0.3, 0.55, p.y);
  float sky = mix(7.0, 6.0, smoothstep(0.42, 0.95, p.y)) + puffs * 0.9;
  vec3 color = vec3(0.12 + rays + corona + puffs * 0.35, sk_stop(sky), corona * 1.6 + puffs * 0.35);
  color = sk_over(color, vec3(0.85, sk_stop(7.0), 1.0), disc);

  for (int i = 0; i < 4; i++) {
    float depth = float(i) / 3.0;
    float crest = th_crest(p.x, depth);
    float below = crest - p.y;
    float spacing = mix(0.011, 0.028, depth);
    float bend = (sk_noise(vec2(p.x * 3.0, depth * 9.0)) - 0.5) * spacing * 1.2;
    float rung = (below + bend) / spacing;
    float band = fract(rung);
    float terrace = floor(rung);
    float bank = smoothstep(0.12, 0.0, band) + smoothstep(0.86, 1.0, band);
    float paddy = smoothstep(0.2, 0.5, band) * smoothstep(0.85, 0.55, band);
    float glint = 0.5 + 0.5 * sin(terrace * 1.7 + p.x * 2.0 + t * 0.1);
    float tone = mix(0.14, 0.22, depth) + bank * mix(0.3, 0.42, depth) + paddy * glint * mix(0.12, 0.2, depth);
    float rim = exp(-max(below, 0.0) * 90.0);
    float ground = smoothstep(0.28, 0.0, p.y);
    float shade = mix(4.2, 1.4, depth) - bank * 0.9 + paddy * glint * 1.6 - ground * 1.4;
    vec3 hill = vec3(tone + rim * 0.5, sk_stop(shade + rim * 1.2), paddy * glint * 0.3 + rim * (1.0 - depth) * 0.5);

    float slot = floor(p.x / 0.028);
    float treeX = (slot + 0.5) * 0.028;
    float treeTop = th_crest(treeX, depth);
    float tree = step(0.72, sk_hash(vec2(slot, float(i) + u_seed))) * step(length((p - vec2(treeX, treeTop + 0.012)) * vec2(1.0, 0.8)), 0.013 * (0.6 + depth));
    color = sk_over(color, vec3(0.42, sk_stop(mix(2.6, 1.6, depth)), 0.0), tree);
    color = sk_over(color, hill, step(0.0, below));

    float drift = sk_fbm(vec2(p.x * 2.0 - t * 0.025, p.y * 5.0 + float(i) * 3.0));
    float mist = exp(-abs(below + 0.02) * 30.0) * smoothstep(0.4, 0.8, drift) * step(below, 0.0);
    color = sk_over(color, vec3(0.24, sk_stop(6.5), 0.2), mist * 0.85);
  }

  return color;
}
`,
  palette: {
    dark: {
      ramp: [
        "#190c07",
        "#3b1a0f",
        "#702f16",
        "#c06a26",
        "#e9a338",
        "#a3b27a",
        "#8b87bb",
        "#f7e3b6",
      ],
      accent: "#ffb562",
      wash: 0.92,
      lift: 1.0,
      calm: 2.0,
    },
    light: {
      ramp: [
        "#3c1b0f",
        "#7c3517",
        "#b6552a",
        "#dc8c3a",
        "#f0b552",
        "#aabd85",
        "#a7a5d6",
        "#fcf0d8",
      ],
      accent: "#f2862f",
      wash: 0.8,
      lift: -1.1,
      calm: 7.0,
    },
  },
};
