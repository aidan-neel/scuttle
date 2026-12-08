# Choreography

How several elements move together when one event moves them all: a list entering, a hero reveal, a view swap inside a container, a chip leaving while its siblings close the gap, a step in a multi-step flow. A single element's easing, duration, and origin live in [motion.md](motion.md). This file covers order, overlap, timing, and what stays still. It is adapted from Emil Kowalski's [skills](https://github.com/emilkowalski/skills) (MIT), the `choreograph` skill and its recipes.

Good choreography mostly cuts moving parts and runs the rest in parallel. Sequence only when order carries meaning: reading order, cause and effect, or one thing arriving before another. In a good sequence, each part starts before the last one ends. In a bad one, the user waits for each part to finish.

## Rules

1. **One entrance per container.** When the panel slides in, its content is already there. Never animate a parent's entrance and also stagger its children.
2. **No stagger on frequent or keyboard-opened UI.** Dropdown items, menu rows, command palettes, tab content, and list rows opened many times a day appear together, or with no animation.
3. **No uniform stagger.** Equal delay, distance, duration, and easing on every item hides which one matters. Vary the timing by importance.
4. **Never block input.** Everything visible is clickable at once. A delayed item never holds back a button the user is reaching for.
5. **Survive interruption.** A sequence that breaks or replays out of order when triggered mid-flight isn't done.

## Cast the roles

List every element that moves on the event, with `file:line`, and give each one a role before you write any timing.

| Role | What it is | Treatment |
|---|---|---|
| Lead | The one thing the user must notice: the title, the new view, the item acted on | Moves first, travels furthest, runs longest |
| Support | Secondary content that follows: subtitle, actions, the rest of the list | Shorter, smaller motion after the lead |
| Decoration | Pills, badges, background accents, dividers | Fades in place, or nothing |
| Static | Everything else, including containers whose content animates | Doesn't animate |

One Lead per container. When two elements both want to lead, the layout has a hierarchy problem that motion can't fix, so say so. Most groups shrink here: a side panel with eight menu items becomes one move, the panel slides and the items are already in it.

## Relate each pair

Pick one relationship for each pair of moving parts and write down why.

```
Same visual object or the same moment?
├── Yes → Together. Same start, same timing family.
└── No → Does the order carry meaning?
         ├── No → Together. Order without meaning is delay.
         └── Yes → Would both at once look broken (overlap, passing through, two dense views fighting)?
                   ├── Yes → Sequence. The second starts as the first ends, or just before.
                   └── No → Overlap. A stagger: the second starts while the first still moves.
```

**Carry** is the fifth option. When you can't steer a child directly, as with a shared `layoutId` morph, animate the parent and let the children ride along. Images flying into a bin drop with the bin because their container moves.

### Together

- **A leaving element stops taking space at once.** Pull it out of the layout at removal so its siblings close the gap while it fades, not after. In Motion that is `AnimatePresence mode="popLayout"`. Without a library, set the leaving element to `position: absolute` at its current offset (parent `position: relative`), then animate it out.
- **A view swap in one container is a crossfade.** The old view exits while the new one enters, so use `popLayout` here too, not the default `sync` mode that stacks both until the exit ends.
- **One component, one timing family.** A drawer that opens in 500ms and resizes in 200ms reads as two objects. Give both one duration. Inner content may take a lighter curve than the container, within the same easing family. Set the family once with `MotionConfig` or one shared custom property.

### Overlap

- **Product UI: 30–80ms between items, total at or under 300ms.** In a long list, stagger the first five and give the rest the fifth item's delay. Item 20 never waits twenty steps.
- **Marketing and first-run moments get more room:** 100–150ms steps on 500–600ms entrances, seen once per visit.
- **Order by importance, not DOM order.** Put the title and first paragraph on one beat when they read as one unit.
- **Vary the treatment as well as the delay.** The lead slides furthest, support slides less, decoration only fades. Delays that shrink along the group (`stagger(0.03, { ease: "easeOut" })`) read as organic.
- **Direction follows reading order or the cause.** Top to bottom for content, outward from the point of interaction for what the user triggered.

### Sequence

Only when overlap looks wrong:

- Two dense states in a container that changes width and height. The old content leaves before the new starts (`mode="wait"`).
- One element would visibly pass through another. Show the front face of a target only as the items land, timed with a delay.
- Drawing with a cause and an effect. The checkbox square draws, then the check, both with `forwards` or `both` fill.

Start the second move just before the first ends, so there is no pause between them.

## Sync secondary motion

- **Hook each effect to its cause.** In hover-then-click, the background pulses on the click, with the press, not on hover.
- **Land accents with the lead.** Lines or sparkles around an icon finish as the main shape lands, a burst in the last 20% of the timeline (`times: [0.7, 0.9]`), the main line first and the rest about 40ms behind.
- **A repeat action skips the buildup.** Once hover has settled, a click plays at once with the same proportions, earlier in its timeline.

## Scale timing to the change

- **Duration by distance.** A container resizing between views takes `clamp(0.15s, Δheight / 500, 0.27s)` for its content fade, so a small jump doesn't flicker and a large one doesn't drag.
- **Bounce by size.** Smaller elements need a little more bounce to read the same. This applies only where motion.md allows bounce at all.
- **Few states, hardcoded values.** With a handful of transitions, tune each one by hand. Reach for a formula only when there are too many to tune.

```tsx
const fade = Math.min(Math.max(Math.abs(height - prevHeight) / 500, 0.15), 0.27);
```

## Direction and exits

- **Direction follows the mental model.** Forward moves content left, so the new view enters from the right. Back moves it right. Sibling menus enter from the side of the trigger the user came from.
- **Exits read their direction when they start.** Pass it through `custom` on both `AnimatePresence` and the child, or the leaving view uses its old direction.
- **Exits are simultaneous, shorter, and simpler.** Never reverse-stagger items out when something closes. Everything leaves at once.
- **An exit mirrors its entry.** What slid in from the right leaves toward the right.

```tsx
const variants = {
  initial: (d: number) => ({ x: `${110 * d}%`, opacity: 0 }),
  active: { x: "0%", opacity: 1 },
  exit: (d: number) => ({ x: `${-110 * d}%`, opacity: 0 }),
};

<MotionConfig transition={{ type: "spring", duration: 0.3, bounce: 0 }}>
  <AnimatePresence mode="popLayout" initial={false} custom={direction}>
    <motion.div key={step} custom={direction} variants={variants} initial="initial" animate="active" exit="exit" />
  </AnimatePresence>
</MotionConfig>
```

In a small container, swap the 110% slide for a crossfade with an 8px shift and a light blur.

## Interruption

- **Re-trigger mid-sequence.** Hover out halfway, press Next twice fast, switch menus while one opens. Each run stops the in-flight animations before it starts new ones. Never stack them.
- **Finish the reset before chaining.** An idle loop resumes only after every reset animation ends (`await Promise.all(...)`).
- **Rapid swaps can leave two children mounted.** Check it, and give each child a stable, unique `key`.

## Attention loops

An idle animation that invites a tap waits about 2.5s before its first run and repeats rarely (`repeatDelay: 6`). It stops while the user interacts and resumes only after that interaction's reset ends.

## Reduced motion

Collapse the choreography, don't shorten it. Under `prefers-reduced-motion: reduce`, drop the delays and the movement, keep opacity, and show the group together. When the sequence is the explanation, such as a step-by-step illustration, cut between its frames.

## Implementation

Use the lightest tool that expresses the relationships.

**CSS, for one-shot entrances.** A per-item `--delay` with shrinking gaps, on a keyframe with `animation-fill-mode: both` so delayed items don't flash their end state first. Leave out `to` and the keyframe ends at the element's own styles.

```css
/* Marketing hero, seen once per visit */
.stagger > * { animation: enter 0.6s var(--ease-out) both; animation-delay: var(--delay, 0ms); }
@keyframes enter { from { opacity: 0; transform: translateY(10px); } }
@media (prefers-reduced-motion: reduce) {
  .stagger > * { animation-name: fade; animation-delay: 0ms; }
  @keyframes fade { from { opacity: 0; } }
}
```

Set `--delay` per element in this marketing example: title and first paragraph at `0ms`, the next paragraph at `120ms`, the actions at `200ms`.

**Motion variants, for groups that enter and exit with state.** One variant per role, and the parent's stagger sets only when each starts. `stagger(0.05, { from: "center" })` radiates from the middle, and a numeric `from` radiates from the item the user touched. Older Motion versions take `staggerChildren` instead of `delayChildren: stagger(...)`. These are product values. With five children the last starts at about 140ms, and the group ends within 300ms. Past five, set each item's delay yourself so the rest share the fifth item's.

```tsx
const list = { hidden: {}, show: { transition: { delayChildren: stagger(0.03, { ease: "easeOut" }) } } };
const lead = { hidden: { opacity: 0, y: 12 }, show: { opacity: 1, y: 0, transition: { duration: 0.2, ease: [0.23, 1, 0.32, 1] } } };
const support = { hidden: { opacity: 0, y: 6 }, show: { opacity: 1, y: 0, transition: { duration: 0.15, ease: [0.23, 1, 0.32, 1] } } };
const decoration = { hidden: { opacity: 0 }, show: { opacity: 1, transition: { duration: 0.15 } } };
```

**Leaving items.** `layout` on each item, `exit={{ opacity: 0, scale: 0.95 }}` over 200ms `--ease-out`, inside `AnimatePresence mode="popLayout" initial={false}`.

**`useAnimate`, only for coordination across several events** (hover, click, idle timer) where you must await completion. Keep the running animations in a ref and stop them all before each new run.

## Timeline

Write the timeline before you code, and put it in the brief or the hand-off. One row per moving element, in start order. This example is a marketing hero:

| Element | Role | Starts | Duration | Motion | Relationship |
|---|---|---|---|---|---|
| Title | Lead | 0ms | 600ms | fade, 12px rise | none |
| Subtitle | Support | 80ms | 500ms | fade, 8px rise | Overlaps title |
| Actions | Support | 140ms | 500ms | fade, 6px rise | Overlaps subtitle |
| Pill | Decoration | 0ms | 400ms | fade only | Together with title |
| Background | Static | | | | |

Check it against the budgets: product groups done within 300ms, nothing staggered on a frequent surface. Below the table, list up to five elements you took motion away from, each with its reason ("menu items: the panel carries them"). Then name the moment to check frame by frame on a recording, because the timeline alone doesn't show whether the parts overlap or wait for each other. Last, imagine using it fifty times in a day. If you'd skip the animation, cut it.
