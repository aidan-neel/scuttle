import { SCENE_KIT } from "@/components/backdrop/scenes/kit";
import type { BackdropScene } from "@/components/backdrop/scenes/kit";

export const RIDGELINE_DUSK: BackdropScene = {
  id: "ridgeline-dusk",
  name: "Ridgeline Dusk",
  charset: "ascii",
  speed: 1,
  stillTime: 18,
  field: `${SCENE_KIT}
float rd_crest(float x, float depth, float layer) {
  float width = mix(0.2, 0.52, depth);
  float cell = floor(x / width);
  float h = 0.0;
  for (int j = -1; j <= 1; j++) {
    float id = cell + float(j);
    float center = (id + 0.2 + 0.6 * sk_hash(vec2(id, layer + u_seed))) * width;
    float peak = 0.4 + 0.6 * sk_hash(vec2(id + 9.1, layer + u_seed));
    float skew = mix(0.65, 1.5, sk_hash(vec2(id + 3.3, layer + u_seed)));
    float dx = (x - center) / width;
    float fall = dx < 0.0 ? 1.5 * skew : 1.5 / skew;
    h = max(h, peak - abs(dx) * fall);
  }
  h += (sk_fbm(vec2(x * 9.0 / width, layer * 3.0)) - 0.5) * 0.18;
  return mix(0.22, 0.0, depth) + mix(0.16, 0.34, depth) * max(h, 0.0);
}

vec3 field(vec2 uv, float aspect, float t) {
  vec2 p = vec2((uv.x - 0.5) * aspect, uv.y);
  vec2 sun = vec2(-0.2 * aspect, 0.31);
  vec2 moon = vec2(0.3 * aspect, 0.82);
  float moonDist = length(p - moon);
  float sunDist = length((p - sun) * vec2(1.0, 1.15));

  float horizon = smoothstep(0.62, 0.24, uv.y) * exp(-abs(p.x - sun.x) * 0.9);
  float sunGlow = exp(-sunDist * 5.5);
  float cloud = sk_fbm(vec2(p.x * 1.6 - t * 0.012, uv.y * 7.0 + u_seed * 0.1));
  float streaks = smoothstep(0.52, 0.8, cloud) * smoothstep(0.32, 0.6, uv.y);
  float stars = sk_stars(p, t, 0.12) * smoothstep(0.62, 0.9, uv.y);
  float halo = exp(-moonDist * 12.0) * 0.22;
  float disc = smoothstep(0.062, 0.056, moonDist);
  float craters = sk_fbm(p * 30.0 + u_seed) * 0.3;
  float sky = mix(3.0, 4.4, smoothstep(0.98, 0.5, uv.y)) + horizon * 1.6 + sunGlow * 2.4 + streaks * 1.1;
  vec3 color = vec3(
    0.1 + streaks * 0.45 + horizon * 0.2 + stars * 0.9 + halo + sunGlow * 0.35,
    sk_stop(sky + halo * 4.0),
    streaks * horizon * 0.5
  );
  color = sk_over(color, vec3(0.62 - craters, sk_stop(6.4), 0.0), disc);
  color = sk_over(color, vec3(0.88, sk_stop(7.0), 0.3), smoothstep(0.052, 0.046, sunDist));

  float streak = fract(t * 0.04 + u_seed * 0.013);
  vec2 head = vec2(mix(-0.1, 0.5, streak) * aspect, mix(0.96, 0.72, streak));
  vec2 tail = p - head;
  float along = dot(tail, vec2(-0.906, 0.423));
  float across = abs(dot(tail, vec2(0.423, 0.906)));
  float meteor = step(streak, 0.12) * smoothstep(0.01, 0.0, across) * smoothstep(0.18, 0.0, along) * step(0.0, along);
  color.x += meteor * 0.75;

  for (int i = 0; i < 5; i++) {
    float depth = float(i) / 4.0;
    float crest = rd_crest(p.x, depth, float(i));
    float below = crest - uv.y;
    float slope = (rd_crest(p.x + 0.01, depth, float(i)) - rd_crest(p.x - 0.01, depth, float(i))) / 0.02;
    float lit = smoothstep(-0.15, 0.35, slope);
    float gully = sk_noise(vec2(p.x * 34.0, uv.y * 3.0 + float(i) * 7.0));
    float rim = exp(-max(below, 0.0) * mix(170.0, 90.0, depth));
    float fade = smoothstep(0.0, 0.3, below);
    float body = mix(0.2, 0.3, depth) + lit * mix(0.34, 0.5, depth) * (1.0 - fade * 0.45) + gully * 0.1;
    float shade = mix(3.2, 0.2, depth) + lit * mix(1.3, 1.6, depth) * (1.0 - fade * 0.6) - fade * depth * 0.4;
    vec3 ridge = vec3(body + rim * 0.45, sk_stop(shade + rim * 0.8), rim * lit * 0.9);
    color = sk_over(color, ridge, step(0.0, below));

    float above = -below;
    float drift = sk_fbm(vec2(p.x * 2.2 - t * 0.03 * (1.0 + depth), uv.y * 6.0 + float(i) * 2.0));
    float mist = exp(-abs(above - 0.015) * 34.0) * smoothstep(0.45, 0.8, drift) * (1.0 - depth * 0.5);
    color = sk_over(color, vec3(0.26, sk_stop(4.2), 0.0), mist * step(0.0, above + 0.025));
  }

  return color;
}
`,
  palette: {
    dark: {
      ramp: [
        "#120c18",
        "#1f1838",
        "#362a5e",
        "#5c4784",
        "#8c78b4",
        "#c6704a",
        "#eda14f",
        "#f8d690",
      ],
      accent: "#ff8a3d",
      wash: 0.9,
      lift: 1.1,
      calm: 1.2,
    },
    light: {
      ramp: [
        "#231a4a",
        "#3a2a7a",
        "#5f47a8",
        "#9a86cc",
        "#c6b9e6",
        "#ec9064",
        "#f5b676",
        "#fbe2b0",
      ],
      accent: "#e5582a",
      wash: 0.82,
      lift: -1.2,
      calm: 7.0,
    },
  },
};
