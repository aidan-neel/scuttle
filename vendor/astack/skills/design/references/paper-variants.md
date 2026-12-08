# Three canvas variants (Bard, Paper, or HTML scratch)

Before you build a new screen, a new component, or a redesign, make three variants on a design canvas and let the user pick one. Skip it when the layout is already fixed: matching a mockup or a named reference, polishing or fixing an existing screen, or extending a screen whose siblings set the layout. Then write `skip: layout set by <what>`.

Prefer canvas backends in this order: **Bard → Paper → HTML scratch**.

- **Bard (default)** is a headless, Paper-compatible canvas MCP server that implements all 28 Paper tools plus 7 component tools (`create_component`, `update_component`, `list_components`, `delete_component`, `create_instance`, `update_instance`, `detach_instance`).
- **Paper (fallback)** uses the same core tool set when Bard is absent or unreachable.

Tool prefixes vary by harness, so this file names them bare: `get_guide`, `list_resources`, `get_basic_info`, `create_file`, `open_file`, `create_page`, `create_tokens`, `get_font_family_info`, `create_artboard`, `write_html`, `get_screenshot`, `export`, `get_jsx`, `get_computed_styles`, `finish_working_on_nodes`.

Before starting work, check canvas availability in order:

1. **Try Bard first.** If the session lists Bard tools, probe with `get_basic_info` or `list_resources`. If it responds, use Bard.
2. **Fall back to Paper.** If Bard is absent or its probe fails, and the session lists Paper tools, probe Paper with `get_basic_info` or `list_resources`. If it responds, use Paper.
3. **If neither Bard nor Paper is reachable:**
   - In an **interactive session**, tell the user neither Bard nor Paper is open/connected and ask whether they want to connect Bard (or open Paper) first or proceed with [Without a canvas (HTML scratch)](#without-a-canvas-html-scratch). Do not silently skip the canvas in an interactive session.
   - Only in **autonomous runs** (where nobody is there to answer: **full-send**, **full-stop**, Autopilot, or scheduled tasks) may you skip waiting, note once that neither Bard nor Paper was available, and move directly to [Without a canvas (HTML scratch)](#without-a-canvas-html-scratch).

## 1. Read the canvas guide

Call `get_guide` with topic `paper-mcp-instructions` once per session and follow its mechanics: write one visual group per call, review with `get_screenshot` after each section, check fonts with `get_font_family_info` before the first text, switch a clipped artboard to `height: fit-content`, never show node IDs to the user, and finish with `finish_working_on_nodes`. On Bard, you can also read topic `components` when shared UI parts repeat across variants.

The guide's styling advice (mood words, palette pairings, Swiss editorial type, light mode first) is its default taste, not the style. The [style spec](style-spec.md) wins every conflict. Use that advice only for what nothing else settles: the two open directions when no style is set.

## 2. Plan the three

What the variants explore depends on what is already set.

- **The style is set** (given in the request, or the project's own): all three follow the one spec. They differ in composition: layout, hierarchy, density, what leads (the data, the main action, the content), and the navigation pattern.
- **Nothing sets the style:** one variant uses the default visual language in [style.md](style.md). The other two each get a short spec of their own (character, type, color, depth, motion) with a clearly different point of view, not a recolor of the first.

Give each variant a name for its direction ("Ledger", "Quiet", "Editorial"), never A, B, or C, and a one-line thesis that states its bet ("Ledger: the table leads, filters live in a rail"). Use the same realistic content in all three, with the longest real values, so the comparison is about design, not data.

## 3. Post the plan first

Before any canvas change, post the canvas backend (Bard or Paper), target file (step 4), the style spec (or the three specs), each thesis, and the shared content to the user. This is a heads-up, not a question. Keep going while they read.

## 4. Set up the canvas

- Pick the target file. Use the file the user named, or the file currently open when it is clearly about this work. Otherwise make a new one with `create_file`, named for the task, in the folder that holds the project's other canvas files (from `list_resources`), then `open_file`. Never write into a file about other work, even when it is the one open. When `create_file` fails, ask the user which file to use.
- Read its pages, tokens, and fonts with `get_basic_info`. Never draw on existing artboards. `create_page` named `<task> variants`, and pass its `pageId` to every `create_artboard`.
- Tokens: when the style is the project's and the file already has its tokens, use them. When the three share one spec, add its tokens once with `create_tokens`. When they each have their own spec, prefix each one's tokens with its direction (`--ledger-accent`, `--quiet-accent`).

## 5. Build each variant

Run this on the `design` size model (per `SKILL.md` model routing). If Bard or Paper is connected to the `design` subagent, it builds all three artboards one after another. If the canvas MCP is connected only to the parent session, have a `design`-size subagent write the style spec and the HTML/CSS for each variant, then write those onto Bard or Paper from the parent session so the `design` model still owns the visual craft.

- One artboard per variant, named `<Direction> · <thesis>` (`Ledger · the table leads`), at the target pixel size: `1440px`×`900px` for desktop, `390px`×`844px` for a mobile-first product (use the `mobile-status-bar` guide for the status bar; avoid `vw`/`vh` on artboards).
- Build it a section at a time with `write_html`. After each section, review the screenshot against the checkpoints and the spec, and fix it before the next.
- On Bard, extract repeating controls or cards with `create_component` and place them with `create_instance` when it keeps the three variants consistent.
- A variant is a comp of the main populated state. Hover, empty, and error states come in the code build.
- End each artboard at `height: fit-content` when the content runs past it.

## 6. Compare

Take `get_screenshot` of each finished artboard and compare them side by side against the spec, the [craft](craft.md) rules, and the [anti-slop](anti-slop.md) tells the spec didn't choose. Pick the one you'd build. Say why in two sentences, and name anything worth borrowing from the others.

Export all three with `export` as PNG at 2x. Copy or download them into the proof folder as `variants/<direction>.png`, with the direction in kebab-case. The proof folder is `~/.local/state/astack/proof/<repo>/<branch-or-slug>/`, unless your brief names another one.

## 7. The user picks

Ask the user to pick. The question has to stand alone: name the canvas (Bard or Paper), file and page, give each artboard's name and thesis, give the PNG paths, and say which one you recommend and why. Offer the three by direction name. The user can also describe a mix ("Ledger's layout with Quiet's header"). Wait for the answer.

In an autonomous run, nobody is there to answer. That covers the **full-send** and **full-stop** skills, the Autopilot playbooks, a scheduled task, and any request that says not to wait. Take your own pick, keep going, and put the comparison and your pick in the reply.

## 8. Hand the pick to the build

- Call `get_jsx` on the chosen artboard with `includeNodeIds: false`, in `tailwind` format when the project uses Tailwind. Save it as `variants/chosen.jsx`. Call `get_computed_styles` on the nodes whose exact values matter, such as type, colors, radii, and shadows, and save the result as `variants/chosen-styles.json`.
- Code takes its values from those exports, translated into the project's components and tokens. Never read a value off a screenshot.
- The chosen PNG is the reference the build's verification round compares against.
- Call `finish_working_on_nodes` with the three artboard IDs.

## Without a canvas (HTML scratch)

Never enter this path silently during an interactive session: tell the user neither Bard nor Paper is open or connected first and get their go-ahead to build HTML scratch / throwaway code variants instead (autonomous runs note it once and continue). Then make the same three variants as standalone HTML scratch pages or throwaway code. Plan, post, compare, and let the user pick exactly as above.

- For standalone HTML scratch variants, write one self-contained HTML file per direction in the proof folder (`variants/<direction>.html`), render desktop and mobile screenshots with **control-ui**, and compare them side by side.
- For in-app throwaway code variants, commit what the variants need and spawn one `go-worker` subagent per variant on the `design` size, each in its own worktree and in the background. Give every one the same brief with its own thesis, plus these rules: the layout is set by its thesis, so it skips the design skill's variant step; throwaway code with the craft bar in step 4 of the **Prototype** playbook; its spec only; and desktop and mobile screenshots saved to `.../variants/<direction>/`. Where you can't run subagents in parallel, build the three yourself behind one switcher per the **Prototype** playbook.
- The chosen variant's code and shots carry into the build the same way the canvas exports do.
