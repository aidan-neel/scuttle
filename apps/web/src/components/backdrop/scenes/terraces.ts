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
  vec3 color = vec3(rays + corona, 0.6 + corona, 0.5 + corona);
  color = sk_over(color, vec3(0.85, 1.0, 1.0), disc);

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
    float sky = 0.5 + 0.5 * sin(terrace * 1.7 + p.x * 2.0 + t * 0.1);
    float tone = mix(0.14, 0.22, depth) + bank * mix(0.3, 0.42, depth) + paddy * sky * mix(0.12, 0.2, depth);
    float shade = mix(0.75, 0.2, depth) + paddy * sky * 0.4;
    float rim = exp(-max(below, 0.0) * 90.0);
    vec3 hill = vec3(tone + rim * 0.5, shade + rim * 0.2, paddy * sky * 0.35 + rim * (1.0 - depth) * 0.4);

    float slot = floor(p.x / 0.028);
    float treeX = (slot + 0.5) * 0.028;
    float treeTop = th_crest(treeX, depth);
    float tree = step(0.72, sk_hash(vec2(slot, float(i) + u_seed))) * step(length((p - vec2(treeX, treeTop + 0.012)) * vec2(1.0, 0.8)), 0.013 * (0.6 + depth));
    color = sk_over(color, vec3(0.5, 0.25, 0.0), tree);
    color = sk_over(color, hill, step(0.0, below));

    float drift = sk_fbm(vec2(p.x * 2.0 - t * 0.025, p.y * 5.0 + float(i) * 3.0));
    float mist = exp(-abs(below + 0.02) * 30.0) * smoothstep(0.4, 0.8, drift) * step(below, 0.0);
    color = sk_over(color, vec3(0.24, 0.95, 0.2), mist * 0.85);
  }

  color.x *= sk_calm(uv, aspect);
  return color;
}
`,
};
