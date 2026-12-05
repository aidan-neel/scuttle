import { COMPOSER, js, type ScenarioContext } from "./scenarioKit.ts";
import { calibrate } from "./transitionCalibration.ts";
import {
  beginTransition,
  endTransition,
  installTransitionProbe,
  revealPopOuts,
} from "./transitionProbe.ts";

export interface Matrix extends ScenarioContext {
  readonly failures: Array<string>;
  readonly reduced: boolean;
}

const SHOWN_DETAILS = 6;

const firstFew = (items: ReadonlyArray<string>) => items.slice(0, SHOWN_DETAILS);

export const until = (ctx: ScenarioContext, expression: string, timeoutMs = 15_000) =>
  ctx.page.waitFor(expression, timeoutMs);

export const textOf = (selector: string) =>
  `[...document.querySelectorAll(${js(selector)})].map((el) => el.textContent).join(" ")`;

export const clickButton = async (ctx: ScenarioContext, scope: string, text: string) => {
  await until(
    ctx,
    `[...document.querySelectorAll(${js(`${scope} button`)})].some((b) => b.textContent.trim() === ${js(text)} && !b.disabled)`,
  );
  const button = await ctx.page.pick(`${scope} button`, { text, exact: true });
  if (button === null) throw new Error(`No "${text}" button in ${scope}`);
  await ctx.page.click(button);
};

/**
 * Samples one live change per frame and names each check after it. A driver error fails the
 * transition's own check and the matrix moves on to the next one. Under reduced motion, changes
 * may land instantly, so the rules are that every visible row settles once, the Lead's face stays
 * lit while it changes slots, and a leaving reveal fades instead of being clipped away. `settlesOnce`
 * holds a normal-motion change to the settle-once rule too.
 */
export const transition = async (
  ctx: Matrix,
  title: string,
  trigger: () => Promise<unknown>,
  options = { settlesOnce: false },
): Promise<void> => {
  const { page, check, failures } = ctx;
  const name = ctx.reduced ? `Reduced motion · ${title}` : title;
  await beginTransition(page);
  let error: string | null = null;
  try {
    await trigger();
  } catch (cause) {
    error = cause instanceof Error ? (cause.message.split("\n")[0] ?? "") : String(cause);
  }

  const report = await endTransition(page);
  ctx.note(`TRANSITION ${name} ${JSON.stringify(report)}`);
  if (!check(`${name}: the change ran`, error === null, error ?? undefined)) {
    failures.push(`${name}: did not run (${error})`);
    return;
  }

  const settles = [
    "every visible row settles once, with no there-and-back",
    report.reversals,
  ] as const;
  const results = ctx.reduced
    ? ([
        settles,
        ["the Lead's face never dims below half on its way to a new slot", report.faceDips],
        [
          "a leaving reveal fades where it sits instead of clipping away",
          revealPopOuts(report.pops),
        ],
      ] as const)
    : [
        ["nothing pops in or out at full opacity", report.pops] as const,
        ["words never swap in one frame", report.swaps] as const,
        ["nothing moves or resizes faster than 40px per 16.7ms", report.fast] as const,
        ["nothing blinks out and back within 600ms", report.blinks] as const,
        ...(options.settlesOnce ? [settles] : []),
      ];
  for (const [label, found] of results) {
    check(`${name}: ${label}`, found.length === 0, firstFew(found));
    if (found.length > 0) failures.push(`${name} | ${label} | worst: ${found[0]}`);
  }
};

export const openBot = async (ctx: Matrix, agentId: string, options = { calibrate: false }) => {
  await ctx.page.resize(1440, 900);
  await ctx.page.goto(ctx.url(`/bots/${agentId}`));
  await ctx.page.waitForSelector(COMPOSER, 20_000);
  const reduces = await ctx.page.eval(`matchMedia("(prefers-reduced-motion: reduce)").matches`);
  if (reduces !== ctx.reduced) {
    throw new Error(`The page reports reduced motion ${String(reduces)}, expected ${ctx.reduced}`);
  }

  await Bun.sleep(1_200);
  await installTransitionProbe(ctx.page);
  if (options.calibrate) await calibrate(ctx, ctx.reduced);
};
