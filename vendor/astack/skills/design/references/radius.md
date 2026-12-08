# Border radius

Every nested corner is computed, never eyeballed, then checked on screen. A [style spec](style-spec.md) chooses the radius tiers. It never turns off the math. A spec that wants square corners sets them all to 0.

## The math

Two corners match when their arcs share a center. Measure the **gap** between the two border-box edges at that corner: the outer border plus the padding, and any margin or offset. A hairline drawn as a `box-shadow` takes no layout space, so it adds nothing to the gap.

| Case | Radius |
|---|---|
| Inner from outer | `inner = outer − gap` |
| Outer from inner | `outer = inner + gap` |
| Content flush against a border | `outer − border width`, or clip it with `overflow: clip` on the outer box |
| Gap at or past the outer radius | The inner corner has cleared the curve. Each box takes its own tier. |
| Uneven gap | Make it even. If you can't, set each axis: `(outer − gap x) / (outer − gap y)`. |
| Ring or outline drawn outside | `radius + offset`. `outline` and `box-shadow` spread do this for you. A pseudo-element ring doesn't. |
| Pill in a padded track | Inner `height / 2`, outer `height / 2 + gap`. Two `9999px` values match only when the gap is even on all sides. |
| Joined controls (button group, split button) | Round the group's outer corners, 0 where the parts meet |
| Scaled box | The radius scales with it. Counter it during layout animations (Motion's `layout` does, with `borderRadius` set in `style`). |

Use the radius that renders. A percentage resolves against the box, and the browser shrinks radii that don't fit a side: `9999px` on a 32px-tall button is 16px.

When the result misses a tier, change the gap or the outer radius until both land. A 10px button near a 16px card's corner at 12px of padding would need 4px. Use 16px of padding, which clears the curve, or a 22px card. Derive nested radii so they can't drift: `calc(var(--radius-card) - var(--card-pad))`, with the border width subtracted too when there is one.

A shape that is round by nature (avatar, status dot, radio) keeps its circle. Move it clear of the curve or make its gap even.

## Verify

Both checks are required. The probe finds the numbers, and the crop shows what people see.

**1. Probe.** Run this in the page at each width, and again with every menu, dialog, and selected state open. It lists each nested corner that breaks the math:

```js
(() => {
  const clear = (c) => /^rgba\(.*, 0\)$|\/ 0\)$/.test(c);
  const box = (e) => {
    const s = getComputedStyle(e), b = e.getBoundingClientRect(), k = b.width / e.offsetWidth || 1;
    const r = ['TopLeft', 'TopRight', 'BottomRight', 'BottomLeft'].map((c) => {
      const [x, y = x] = s[`border${c}Radius`].split(' ');
      return [x, y].map((v, i) => v.endsWith('%') ? parseFloat(v) / 100 * [b.width, b.height][i] : parseFloat(v) * k);
    });
    const [tl, tr, br, bl] = r;
    const f = Math.min(1, b.width / (tl[0] + tr[0]), b.width / (bl[0] + br[0]), b.height / (tl[1] + bl[1]), b.height / (tr[1] + br[1]));
    const line = (d) => parseFloat(s[`border${d}Width`]) * k;
    const shadow = s.boxShadow.replace(/(rgba\([^)]*, 0\)|[a-z]+\([^)]*\/ 0\))[^,]*/g, '').includes('px');
    const fill = s.backgroundImage !== 'none' || shadow || !clear(s.backgroundColor) || /^(IMG|VIDEO|CANVAS|IFRAME)$/.test(e.tagName);
    const edge = (d) => line(d) > 0 && !clear(s[`border${d}Color`]);
    const clip = s.overflowX !== 'visible', round = r.flat().some((v) => v > 0);
    const held = round && (clip || e.matches('a, button, input, textarea, select, [role], [tabindex]'));
    const paints = (...d) => fill || held || d.some(edge);
    const seen = e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && b.width > 0 && b.height > 0;
    return { b, r: r.map((c) => c.map((v) => v * f)), line, paints, seen, clip };
  };
  const all = new Map([...document.querySelectorAll('body *')].filter((e) => e instanceof HTMLElement).map((e) => [e, box(e)]));
  const name = (e) => `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ''}.${[...e.classList].join('.')}`;
  const px = (c) => c.map((v) => +v.toFixed(1)).join('/');
  const out = [];
  for (const [e, i] of all) {
    if (!i.seen) continue;
    let p = e.parentElement;
    while (p && !(all.get(p)?.seen && all.get(p).paints('Top', 'Right', 'Bottom', 'Left'))) p = p.parentElement;
    const o = all.get(p);
    if (!o) continue;
    [['Left', 'Top'], ['Right', 'Top'], ['Right', 'Bottom'], ['Left', 'Bottom']].forEach(([h, v], n) => {
      if (!i.paints(h, v)) return;
      const gap = [h, v].map((d) => Math.abs(i.b[d.toLowerCase()] - o.b[d.toLowerCase()]));
      const inside = i.b.left >= o.b.left - 0.5 && i.b.right <= o.b.right + 0.5 && i.b.top >= o.b.top - 0.5 && i.b.bottom <= o.b.bottom + 0.5;
      if (!inside || gap.some((g, a) => g >= o.r[n][a])) return;
      if (o.clip && [h, v].every((d, a) => gap[a] <= o.line(d) + 0.5)) return;
      const want = gap.map((g, a) => o.r[n][a] - g);
      if (want.some((w, a) => Math.abs(w - i.r[n][a]) > 0.6)) out.push(`${name(e)} in ${name(p)} ${v}${h}: gap ${px(gap)}, outer ${px(o.r[n])}, inner ${px(i.r[n])}, want ${px(want)}`);
    });
  }
  return out;
})()
```

It counts a box as visible when it has a fill, a border, or a shadow, or when it is rounded and either clips or takes focus, so a row that only fills on hover is checked at rest. The list is empty, or each line left is a circle by nature with its reason. The probe can't see pseudo-elements, SVG shapes, shadow roots, rotated boxes, or `corner-shape` other than `round`. Compute those by hand, and crop them.

**2. Look.** Crop one corner of each distinct nested pair (card and media, menu and row, track and thumb, field and button, focus ring and control) at 4× device scale or more, in each theme the spec ships. Save them as `radius-<pair>.png` with the other shots and open each one. The band between the two curves keeps one width from edge to edge, with no pinch or bulge at the diagonal, no background showing through a flush corner, and no border thinning on the bend. A crop that looks wrong fails even when the probe is empty.
