# Worst-case data

UI built against kind demo data ("Jane Doe, jane@acme.com, 12 members") breaks on the first real account. This file is the realistic worst case for every value a screen renders, the failure each one causes, the fix, and the dev-only switcher that flips between them. It is adapted from Emil Kowalski's [skills](https://github.com/emilkowalski/skills) (MIT), the `break-ui` skill and its catalog. The **Stress test UI** playbook of the **go** skill runs it end to end. The [verification round](qa.md#verification-round) uses its states for the content shots.

Two ways to waste the test. Nonsense data (`"aaaaaaaa…"`, a 5,000-character name) proves nothing, because the designer is right that it never happens. Stopping at long text misses the breaks that ship: "1 members", the missing avatar, the empty list, the translated badge.

## Rules

- **Plausible or schema-backed.** Each value is something a real user could type, or the actual limit from the validation schema, the database column, or the API contract. No limit found is a finding, so test something long but believable.
- **Change the data, not the component.** The worst case enters at the same boundary as the demo data: the fixture, the mock, the props, the API stub. Never edit markup or CSS to cause a break.
- **One mixed dataset.** Spread the failures across the first rows, the way real data mixes them: row 1 the long name, row 2 the long email, row 3 the one-letter name. The first rows are what's on screen.
- **Dev-only.** The switcher and fixtures never ship to production.
- **Report before fixing.** Some breaks are design decisions. List every break with a fix, then fix what the brief or the user approves.
- Use `example.com`, `example.org`, or `.test` domains, so a fixture never points at a real inbox or site.

## Map the fields

Before you build the dataset, list every rendered value with its source and limit. Include the values people forget: header counts, relative times, badge and status text, labels that come from data, tooltips, avatar images, and the length of the list itself.

| Field | Source | Type | Limit | Optional |
|---|---|---|---|---|
| `name` | `member.name` | string | 255 (`schema.ts:14`) | no |
| `email` | `member.email` | string | no limit found | no |
| `role` | `member.title` | string | 120 | yes |
| `count` | `workspace.memberCount` | int | none | no |

Read limits from the validation schema (Zod, Yup, Valibot), migrations, API types, and `maxLength` attributes. When the form allows 50 characters and the column allows 255, something longer arrives later through an import or the API.

## Catalog

### Names

| Value | Breaks |
|---|---|
| `Aleksandra Wiśniewska-Kowalczyk` | Long, hyphenated, diacritics. Wraps, and the hyphen is a break point |
| `Christopher Alexander Montgomery III` | Suffix. Naive initials give `CI` |
| `Jo`, `J` | Near-empty name column, one-letter initials, a tiny link target |
| `Đặng Thị Ngọc Hân` | Stacked diacritics clipped by tight `line-height` with `overflow: hidden` |
| `王秀英` | CJK with no spaces. One "word" for initials, breaks anywhere |
| `نور الهدى عبد الرحمن` | RTL. Punctuation and icons land on the wrong side without `dir="auto"` |
| `Seán O'Brien-Ó Súilleabháin` | Apostrophe and accents. Escaping, initials, search |
| `María José de la Cruz y Fernández` | Lowercase particles. Initials and last-name sorting |
| `🦊 Fox`, `👩🏽‍💻 Priya` | Emoji first. `.charAt(0)` returns half a surrogate pair. A ZWJ sequence has `.length` 7 or more |
| `  Sam   Lee ` | Extra spaces. Empty words in initials, odd gaps |
| missing | Only an email. The UI needs a fallback |

### Emails, URLs, identifiers

| Value | Breaks |
|---|---|
| `bartholomew.fitzgerald@northwind-industries-holdings.example.com` | No break points. Pushes every sibling off the row |
| `a@b.test` | Shortest real email. A layout sized for long ones looks empty |
| `first.last+billing-notifications@example.com` | Plus-addressing. Validation that rejects `+`, truncation that hides the meaningful part |
| `https://example.com/workspaces/acme/projects/q3-launch/docs/9f8e7d6c5b4a?tab=comments&filter=unresolved` | Overflow. End truncation hides the part that differs |
| `9f8e7d6c-5b4a-4c3d-8e2f-1a0b9c8d7e6f` | UUID. Mono width, a middle-truncation case |
| `Q3 Board Deck — FINAL (revised) v12 [approved by legal].pdf` | End truncation hides the version and extension |
| `IMG_20250914_183022_HDR_portrait_edited_edited.HEIC` | Unbreakable camera file name |

### Labels and copy from data

| Value | Breaks |
|---|---|
| `Senior Product Design Engineer, Platform Infrastructure` | Three lines in a secondary slot |
| `Invitation expired 12 days ago` | A long badge wraps or squeezes the name |
| `Benachrichtigungseinstellungen` | 30-character German compound with no spaces |
| `Paramètres de confidentialité et de sécurité` | Translated copy runs about 30% longer |
| Twelve tags on one item | A wall of tags. Needs a `+8` overflow |
| `Untitled`, empty, `   ` | Collapsed heading, zero-height row |
| `<script>alert(1)</script>`, `&amp;`, `**bold**` | Must render as literal text |
| A newline in a single-line field | Doubles the row, or drops silently |
| A 2,000-character pasted description | Clamp, "Show more", textarea growth |

### Numbers and money

| Value | Breaks |
|---|---|
| `0` | "0 members", an empty bar, division by zero in a percentage |
| `1` | "1 members", "1 days ago" |
| `1284`, `1000000` | Needs `1,284`. A count badge needs `1M` where precision doesn't matter |
| `12345678.9` as currency | `$12,345,678.90` overflows the totals column |
| `-42.5` | Sign, red color logic, accounting parentheses |
| `0.1 + 0.2` | `0.30000000000000004` rendered raw |
| `142%`, `-3%` | Bars and meters past their bounds |
| `null`, `undefined`, `NaN` | Rendered literally |
| `1.284` in `de-DE` | Hardcoded separators are wrong for half the world |
| `99` becoming `100` live | Width jump and jitter |

### Collections

| Value | Breaks |
|---|---|
| 0 items | The empty state, and whether one exists |
| 1 item | A grid that looks broken with one card, "1 of 1" |
| Page size, and page size plus 1 | "Showing 40 of 40", an empty page 2 |
| 1,000 or more, unpaginated | Scroll, render time, memory, and "Showing 40 of 1,284" |
| One item ten times the size of the rest | Rows stretched to the tallest item |
| Identical names | Lists where the name is the only distinguishing field |

### Time

| Value | Breaks |
|---|---|
| Now | "0 seconds ago" instead of "Just now" |
| 12 days, 11 months, 3 years ago | Relative time past a week. Switch to an absolute date after 7 days |
| A future date | "-3 days ago" |
| `1970-01-01` | A zero timestamp shown as a real date |
| `2025-12-31T23:30:00-08:00` | A different day in UTC and in the user's zone |
| `1,284 hours` | A duration that never rolls up to days |

Format with `Intl.RelativeTimeFormat` and `Intl.DateTimeFormat`, never hand-built strings.

### Media and states

| Value | Breaks |
|---|---|
| Avatar URL that 404s, or no avatar | A broken-image icon. The fallback must match real avatars in size |
| 4000×200 or 200×4000 image | Distortion without `object-fit: cover`, a blown-out card |
| Dark logo in dark mode, transparent PNG | Invisible on the background |
| Slow image | Layout shift without dimensions or `aspect-ratio` |
| Loading | Skeletons that don't match the final layout |
| API error | No error state, or a raw `TypeError` on screen |
| Partial data | Optional fields filled on some rows only, so rows misalign |
| Every status at once | All enum values in one list, so badge widths vary |
| No permission | Disabled actions. The row keeps its layout |
| The current user in the list | "You" labels, actions that don't apply to yourself |

## The switcher

A segmented control with one segment per state: **Demo / Worst case / Empty / One / 1,000 rows**. Drop a segment the screen can't reach, such as 1,000 rows on a fixed list of three.

- It swaps the fixture at the data boundary, nowhere else.
- In a project with a dev server, read a `?data=worst` URL param where the fixture is chosen, or render the component with each fixture on a dev-only route. The selection persists in the URL, so a reload keeps it. Gate it behind the dev environment.
- With no project, one self-contained HTML file holds the component and every dataset inline.
- Fixed at the bottom center of the viewport, out of the component's way. Plain chrome, not part of the design: a grey track, a white pill on the active segment, the system font. Switching is instant, with no animation on the content.

## Where to look

Flip through every state at each of these, and screenshot each pair through the **control-ui** skill:

- the component's real container width (a sidebar list is not a full-page list), then 320px, then the widest layout it supports;
- 200% browser zoom, or a raised root font size, because text grows and boxes don't;
- dark mode and RTL (`dir="rtl"` on a wrapper) when the product ships them;
- a touch device or touch emulation, where hover-only actions disappear.

## Failure signatures

What you see on screen, its usual cause, and the fix.

| You see | Cause | Fix |
|---|---|---|
| Avatar or icon squished into an oval | A flex child shrinking | `flex-shrink: 0` on the avatar, icon, and any fixed-size box |
| Text overflows instead of wrapping or truncating | `min-width: auto` on a flex or grid child | `min-width: 0` on the text column, `minmax(0, 1fr)` in grid |
| Email or URL runs past the edge | No break points | `overflow-wrap: anywhere` on that element |
| Trailing action pushed off or clipped | The middle took all the space | `min-width: 0` on the middle, `flex-shrink: 0` on the action |
| Badge wraps to two lines | The badge can shrink | `white-space: nowrap; flex-shrink: 0`, and decide what yields instead |
| Avatar adrift beside a three-line name | `align-items: center` on rows of varying height | `align-items: flex-start` once text can wrap |
| Last row cut mid-glyph | Fixed height with no scroll cue | A visible scrollbar or a fade mask |
| A heading breaks mid-word | `word-break: break-all` | `overflow-wrap: anywhere` |
| Wrong initials, or `�` | `.split(' ')[0][0]` | Graphemes from `Intl.Segmenter`, first and last word skipping Jr, Sr, II, III, an icon fallback |
| A stray `—` or empty line for a missing field | A placeholder rendered for an optional value | Omit the line, or reserve its height on purpose |
| "1 members", "0 member" | A hardcoded plural | `Intl.PluralRules`, or one string per plural category |
| Numbers jitter, columns misalign | Proportional figures | `font-variant-numeric: tabular-nums` |
| `1284`, `1,284.000000001`, `NaN` | A raw number | `Intl.NumberFormat` in the user's locale, with a null guard |
| A translated button label overflows | A fixed-width button | Width from content with a `min-width` |
| Diacritics or tall scripts clipped | Tight `line-height` with `overflow: hidden` | Looser `line-height`, no clipping on text boxes |
| Broken-image icon in the avatar | No error fallback | `onError` falls back to initials, `object-fit: cover` |
| Truncated text nobody can read | An ellipsis and nothing else | A `title` or tooltip, and the full value in a detail view |
| 1,000 rows stutter | Every row rendered | Virtualize or paginate, and say which |
| Raw `<b>`, `&amp;`, or `**text**` | The wrong escaping layer | Escape once, at render. Never inject user data as HTML |

## Wrap, truncate, or clamp

Decide per field, never globally:

- **Wrap** what the user needs in full to identify something: names, titles in a detail view. Two lines is fine. Four means the column is too narrow.
- **Truncate at the end** secondary metadata whose start carries the meaning: a role, a description, a message preview. Keep the full value reachable.
- **Truncate in the middle** values that differ at the end: file names (`Q3-report…v12-final.pdf`), emails on one long domain, paths, hashes. End truncation makes them identical.
- **Clamp** multi-line previews in cards with `line-clamp: 2` (`-webkit-line-clamp` with `display: -webkit-box`), so card heights stay predictable.
- **Never truncate** numbers, amounts, dates, or anything the user compares. Give them the room.

## Report

One row per break, worst first, with the fix location as `file:line`.

| # | Severity | Field | Worst-case value | What happens | Fix |
|---|---|---|---|---|---|
| 1 | Broken | `email` | `bartholomew.fitzgerald@…example.com` | Pushes the ••• menu off the row at 400px | `min-width: 0` on the text column, `overflow-wrap: anywhere` on the email, `flex-shrink: 0` on the menu |
| 2 | Ugly | `count` | `1` | "1 members" | `Intl.PluralRules` |
| 3 | Fragile | `name` | none | No max length in the schema or the form | A matching limit in both |

- **Broken:** content unreadable, an action unreachable, or the wrong data shown.
- **Ugly:** readable but visibly wrong, such as a squished avatar or a wrapped badge.
- **Fragile:** fine today, one realistic step from breaking, such as no limit or no fallback.

After the table, list the decisions with more than one right answer (truncate or wrap, what an empty role shows, paginate or virtualize), each with your recommendation. Then list what held up, so the next person knows what not to touch. After the fixes, flip through every state again, Demo included, because a worst-case fix must not regress the demo. Keep the worst-case fixture as the regression test for the next change.
