import type { ThreadTurn } from "@scuttle/contracts";
import { StrictMode, useRef } from "react";
import { ThreadTurnList } from "../../src/components/thread/ThreadTurnList.tsx";
import { ANCHOR_RESERVE } from "../../src/components/thread/pinRules.ts";
import { useStickToBottom } from "../../src/components/thread/useStickToBottom.ts";
import { useTurnJump } from "../../src/components/thread/useTurnJump.ts";
import {
  afterThisTest,
  deliverFrame,
  FakeScrollBox,
  mountRoot,
  notifyResize,
} from "./stickToBottomHarness.tsx";

const INTRINSIC_PX = 320;
const LAZY_CLASS = "content-visibility";
const REMEMBERS_CLASS = "contain-intrinsic-size:auto";

/** A group's minimum height, with the anchored reserve the view writes to it resolved. */
const minHeightOf = (group: HTMLElement) => {
  const min = group.style.minHeight;
  if (!min.includes(ANCHOR_RESERVE)) return Number.parseFloat(min) || 0;
  const reservePx = Number.parseFloat(group.style.getPropertyValue(ANCHOR_RESERVE)) || 0;
  const addedPx = [...min.matchAll(/\+\s*([\d.]+)px/g)].reduce(
    (sum, [, px]) => sum + Number(px),
    0,
  );

  return reservePx + addedPx;
};

/**
 * Lays turns out the way WebKit does: a turn that newly gains `content-visibility: auto` without a
 * remembered size takes its 320 px placeholder until the next relevance pass gives it back its
 * real height. Only a turn rendered with `contain-intrinsic-size: auto` remembers its size.
 */
class TurnLayout {
  readonly remembered = new Set<string>();
  content: HTMLElement | null = null;

  constructor(readonly heights: Record<string, number>) {}

  articles(): ReadonlyArray<HTMLElement> {
    return [...(this.content?.querySelectorAll<HTMLElement>("article[data-turn-id]") ?? [])];
  }

  articleHeight(article: HTMLElement): number {
    const id = article.dataset["turnId"] ?? "";
    const real = this.heights[id] ?? 0;
    if (!article.className.includes(LAZY_CLASS) || this.remembered.has(id)) return real;
    return INTRINSIC_PX;
  }

  /** Each turn group in order, at least as tall as an anchored group's minimum height. */
  groups(): ReadonlyArray<{ readonly articles: ReadonlyArray<HTMLElement>; readonly px: number }> {
    const byGroup = new Map<HTMLElement, Array<HTMLElement>>();
    for (const article of this.articles()) {
      const group = article.closest<HTMLElement>("[data-turn-group]");
      if (group) byGroup.set(group, [...(byGroup.get(group) ?? []), article]);
    }
    return [...byGroup].map(([group, articles]) => {
      const articlesPx = articles.reduce((sum, article) => sum + this.articleHeight(article), 0);
      return { articles, px: Math.max(minHeightOf(group), articlesPx) };
    });
  }

  height(): number {
    return this.groups().reduce((sum, group) => sum + group.px, 0);
  }

  topOf(turnId: string): number {
    let groupTop = 0;
    for (const group of this.groups()) {
      let top = groupTop;
      for (const article of group.articles) {
        if (article.dataset["turnId"] === turnId) return top;
        top += this.articleHeight(article);
      }
      groupTop += group.px;
    }
    return Number.NaN;
  }

  relevancePass() {
    for (const article of this.articles()) {
      if (article.className.includes(REMEMBERS_CLASS)) {
        this.remembered.add(article.dataset["turnId"] ?? "");
      }
    }
  }
}

interface Jump {
  readonly turnId: string | undefined;
  readonly onHandled: () => void;
  /** False while the conversation still shows a cached copy. */
  readonly settled?: boolean;
}

const NO_JUMP: Jump = { turnId: undefined, onHandled: () => {} };

function TurnListConversation({
  box,
  layout,
  turns,
  jump,
}: {
  readonly box: FakeScrollBox;
  readonly layout: TurnLayout;
  readonly turns: ReadonlyArray<ThreadTurn>;
  readonly jump: Jump;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const { isAtBottom, unpin, anchoredTurnId, scrollHold } = useStickToBottom(
    scrollRef,
    contentRef,
    turns,
    "thread-1",
  );
  const revealTurnId = useTurnJump({
    ...jump,
    settled: jump.settled ?? true,
    turns,
    scrollRef,
    unpin,
  });

  return (
    <div
      ref={(el) => {
        if (el) {
          box.attach(el);
          Object.defineProperty(el, "scrollTo", {
            configurable: true,
            value: (options: ScrollToOptions) => box.scrollTo(options.top ?? 0),
          });
        }
        scrollRef.current = el;
      }}
      data-at-bottom={String(isAtBottom)}
    >
      <div
        ref={(el) => {
          layout.content = el;
          contentRef.current = el;
        }}
      >
        <ThreadTurnList
          turns={turns}
          allTurns={turns}
          threadId="thread-1"
          scrollRef={scrollRef}
          scrollHold={scrollHold}
          anchoredTurnId={anchoredTurnId}
          revealTurnId={revealTurnId}
          returnFocusId="composer"
          onRespondApproval={() => Promise.resolve()}
        />
      </div>
    </div>
  );
}

/** happy-dom has no layout, so a turn scrolled into view goes to the top of the fake box. */
const scrollTurnsIntoView = (layout: TurnLayout, box: FakeScrollBox) => {
  const own = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
  afterThisTest(() => {
    if (own === undefined) Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
    else Object.defineProperty(HTMLElement.prototype, "scrollIntoView", own);
  });
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value(this: HTMLElement) {
      const turnId = this.dataset["turnId"];
      if (turnId !== undefined) box.scrollTo(layout.topOf(turnId));
    },
  });
};

/** Mounts the real turn list under `useStickToBottom` in a scroll box laid out by `heights`. */
export const openTurnList = async (
  turns: ReadonlyArray<ThreadTurn>,
  heights: Record<string, number>,
  {
    jump: initialJump = NO_JUMP,
    strict = false,
  }: { readonly jump?: Jump; readonly strict?: boolean } = {},
) => {
  const layout = new TurnLayout(heights);
  const box = new FakeScrollBox(0);
  Object.defineProperty(box, "contentHeight", { get: () => layout.height() });
  box.clampOnRead = true;
  scrollTurnsIntoView(layout, box);
  let shown = turns;
  let jump = initialJump;
  const view = () => {
    const conversation = (
      <TurnListConversation box={box} layout={layout} turns={shown} jump={jump} />
    );
    return strict ? <StrictMode>{conversation}</StrictMode> : conversation;
  };
  const render = await mountRoot(view());

  /** One browser frame: layout, resize observers, the late scroll event, then frame callbacks. */
  const frame = async () => {
    box.layout();
    await notifyResize();
    await deliverFrame(box);
  };

  await frame();

  return {
    box,
    frame,
    setTurns: async (next: ReadonlyArray<ThreadTurn>) => {
      shown = next;
      await render(view());
      await frame();
    },
    setJump: async (next: Jump) => {
      jump = next;
      await render(view());
      await frame();
    },
    /** Swaps a cached conversation for the loaded one in a single render, as the store does. */
    load: async (next: ReadonlyArray<ThreadTurn>, nextJump: Jump) => {
      shown = next;
      jump = nextJump;
      await render(view());
      await frame();
    },
    article: (turnId: string) =>
      layout.content?.querySelector<HTMLElement>(`article[data-turn-id="${turnId}"]`) ?? null,
    relevancePass: async () => {
      layout.relevancePass();
      await frame();
    },
    articleClass: (turnId: string) =>
      layout.content?.querySelector<HTMLElement>(`article[data-turn-id="${turnId}"]`)?.className ??
      "",
    /** The turn's top edge relative to the top of the view. */
    turnTop: (turnId: string) => layout.topOf(turnId) - box.scrollTop,
    showsAtBottom: () => box.el?.dataset["atBottom"] === "true",
  };
};
