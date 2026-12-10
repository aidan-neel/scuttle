import { innermostOf } from "./nesting.ts";

/** A transcript's width-capped column, the direct child of the box that scrolls it. */
export const READING_COLUMN = "[data-reading-column]";
/**
 * Sent to a transcript's scroll box when its column rewraps outside a commit the view watches, so
 * the view settles its end at once instead of in that frame's resize callbacks.
 */
export const SETTLE_END = "scuttle:settle-end";
const FRAMES = "[data-transcript-row]";
const RESERVE = "[data-anchor-reserve]";
const ROWS =
  "[data-transcript-row] :is(p, li, pre, h1, h2, h3, h4, blockquote, table, hr), [data-user-bubble], [data-crew-handoff], [data-bot-tail]";
const AT_END_PX = 1;
const RESTING_STEP_PX = 16;
const SCRUB_PX = 4000;
const STILL_PX = 0.5;
const REST_UPDATES = 3;
const GIVE_UP_MS = 3000;

/** Where a row sat on screen before the rewrap, and the offset that holds it there now. */
interface Row {
  readonly el: HTMLElement;
  readonly top: number;
  readonly bottom: number;
  scrub: Animation | null;
  offset: number;
  /** The reply box the row sits in, whose own offset moves it too. */
  within: Row | null;
}

/**
 * One transcript through a rewrap. At its end the end stays put: `margin` on the column's first
 * row keeps the scroll height the scroll view last saw, so it neither clamps nor eases, and comes
 * back in steps that resize the column, which the scroll view follows as it would any growth.
 * Partway up, the reader's row keeps its place by scroll.
 */
interface Transcript {
  readonly box: HTMLElement;
  readonly column: HTMLElement;
  readonly lead: { readonly el: HTMLElement; readonly style: string; readonly px: number } | null;
  readonly atEnd: boolean;
  readonly extent: number;
  readonly offset: number;
  readonly lowest: number;
  readonly reader: Row | null;
  readonly rows: ReadonlyArray<Row>;
  readonly frames: ReadonlyArray<Row>;
  /** Each held reply's height once the rewrap landed, so what the stream adds later is told apart. */
  readonly landed: Map<HTMLElement, number>;
  margin: number;
  /** The offset the hold last left the box at, as the box reports it back. */
  written: number;
}

/**
 * Where a row shows `eased` of the way from where it sat to where layout now puts it, as an
 * offset from that layout position. At the transcript's end, `shift` is how far the rows still sit
 * below where they will rest, while a height engine eases the end into view.
 */
export const rowOffset = (row: {
  readonly from: number;
  readonly layout: number;
  readonly shift: number;
  readonly eased: number;
}) => {
  const rest = row.layout + row.shift;
  return row.from + (rest - row.from) * row.eased - row.layout;
};

/**
 * Where the transcript's end sits: its lowest row, or the floor the scroll range stands on below
 * it, the column's end room or an anchored turn's reserve. Rows that grow into that floor leave
 * the scroll range, and so the end, where it was.
 */
export const transcriptEnd = (end: { readonly rows: number; readonly floor: number }) =>
  Math.max(end.rows, end.floor);

const paddingBottomOf = (el: Element) => Number.parseFloat(getComputedStyle(el).paddingBottom) || 0;

const floorOf = (column: HTMLElement) =>
  Math.max(
    column.getBoundingClientRect().bottom,
    ...[...column.querySelectorAll(RESERVE)].map(
      (el) => el.getBoundingClientRect().bottom - paddingBottomOf(el),
    ),
  );

/**
 * The next margin on the way back to zero. Growth comes back a resting step a frame, which the
 * scroll view carries as it comes; shrinking only clamps the offset, so it lands at once.
 */
export const releaseStep = (margin: number) =>
  margin < 0 ? Math.min(0, margin + RESTING_STEP_PX) : 0;

/**
 * Whether the box sits somewhere the hold did not put it: the reader scrolled, by wheel, touch,
 * keyboard or scrollbar. The browser pulling the offset up to a shorter end is not the reader.
 */
export const readerScrolled = (scroll: {
  readonly written: number;
  readonly top: number;
  readonly max: number;
}) => {
  const clamped = scroll.top < scroll.written && scroll.top >= scroll.max - STILL_PX;
  return Math.abs(scroll.top - scroll.written) >= STILL_PX && !clamped;
};

const restsAtEnd = (box: HTMLElement) =>
  box.scrollHeight > box.clientHeight &&
  box.scrollHeight - box.clientHeight - box.scrollTop <= AT_END_PX;

const scrubber = (el: HTMLElement) => {
  const scrub = el.animate([{ translate: `0 ${-SCRUB_PX}px` }, { translate: `0 ${SCRUB_PX}px` }], {
    duration: 2 * SCRUB_PX,
    fill: "both",
    composite: "add",
  });
  scrub.pause();
  scrub.currentTime = SCRUB_PX;
  return scrub;
};

const rowsIn = (found: ReadonlyArray<HTMLElement>, view: DOMRect): Array<Row> =>
  found.flatMap((el) => {
    const r = el.getBoundingClientRect();
    return r.height > 0 && r.bottom > view.top && r.top < view.bottom
      ? [{ el, top: r.top, bottom: r.bottom, scrub: null, offset: 0, within: null }]
      : [];
  });

const readTranscript = (column: HTMLElement): Transcript | null => {
  const box = column.parentElement;
  if (box === null) return null;
  const view = box.getBoundingClientRect();
  const atEnd = restsAtEnd(box);
  const rows = rowsIn(innermostOf([...column.querySelectorAll<HTMLElement>(ROWS)]), view);
  const frames = atEnd ? rowsIn([...column.querySelectorAll<HTMLElement>(FRAMES)], view) : [];
  for (const row of rows) row.within = frames.find((frame) => frame.el.contains(row.el)) ?? null;
  const whole = rows.filter((row) => row.top >= view.top && row.bottom <= view.bottom);
  const lead = [...column.children].find(
    (child) =>
      child instanceof HTMLElement && !/absolute|fixed/.test(getComputedStyle(child).position),
  );

  return {
    box,
    column,
    lead:
      lead instanceof HTMLElement
        ? {
            el: lead,
            style: lead.style.marginTop,
            px: Number.parseFloat(getComputedStyle(lead).marginTop) || 0,
          }
        : null,
    atEnd,
    extent: box.scrollHeight,
    offset: box.scrollTop,
    lowest: transcriptEnd({
      rows: Math.max(...rows.map((row) => row.bottom)),
      floor: floorOf(column),
    }),
    reader: whole.at(-1) ?? rows.at(-1) ?? null,
    rows,
    frames,
    landed: new Map(),
    margin: 0,
    written: box.scrollTop,
  };
};

const scrollTo = (transcript: Transcript, top: number) => {
  transcript.box.scrollTop = top;
  transcript.written = transcript.box.scrollTop;
};

const setMargin = (transcript: Transcript, margin: number) => {
  const { lead } = transcript;
  if (lead === null || margin === transcript.margin) return;
  transcript.margin = margin;
  lead.el.style.marginTop = margin === 0 ? lead.style : `${lead.px + margin}px`;
};

/**
 * Keeps the scroll height and offset the scroll view last saw, whatever the rewrap and height
 * engines did, including an offset layout clamped while the content was briefly shorter.
 */
const holdEnd = (transcript: Transcript) => {
  const { box } = transcript;
  const drift = box.scrollHeight - transcript.extent;
  if (Math.abs(drift) >= STILL_PX) setMargin(transcript, transcript.margin - drift);
  if (Math.abs(box.scrollTop - transcript.offset) >= STILL_PX)
    scrollTo(transcript, transcript.offset);
};

const layoutTop = (row: Row) =>
  row.el.getBoundingClientRect().top - row.offset - (row.within?.offset ?? 0);

const anchorReader = (transcript: Transcript) => {
  const { reader, box } = transcript;
  if (reader === null) return;
  const drift = layoutTop(reader) - reader.top;
  if (Math.abs(drift) >= STILL_PX) scrollTo(transcript, box.scrollTop + drift);
};

const scrubTo = (row: Row, offset: number) => {
  row.offset = offset;
  row.scrub ??= scrubber(row.el);
  row.scrub.currentTime = SCRUB_PX + offset;
  return Math.abs(offset) >= STILL_PX;
};

/**
 * How far a reply sits from where it will rest in the box a height engine holds at a fixed height
 * while it eases: the reply keeps its bottom on the box's bottom, so the reader's lines stay put
 * however the rewrap changed its height. Text the stream adds after the rewrap landed is left
 * below, for the engine to reveal as it would without the hold.
 */
export const heldShift = (box: { readonly gap: number; readonly grown: number }) =>
  box.gap > 0 ? box.gap : Math.min(0, box.gap + box.grown);

const boxShift = (transcript: Transcript, frame: Row) => {
  const box = frame.el.parentElement;
  if (box === null || box.style.height === "") return 0;
  const r = frame.el.getBoundingClientRect();
  const landed = transcript.landed.get(frame.el) ?? r.height;
  transcript.landed.set(frame.el, landed);
  const gap = box.getBoundingClientRect().bottom - (r.bottom - frame.offset);

  return heldShift({ gap, grown: Math.max(0, r.height - landed) });
};

/**
 * A held box whose reply just outgrew it clips that overflow in its engine's resize callback, later
 * in this frame. Landing the end before then would read the overflow as growth.
 */
const awaitsEngine = (transcript: Transcript) =>
  transcript.atEnd && transcript.frames.some((frame) => boxShift(transcript, frame) < 0);

/**
 * Every position is read as layout puts it, without the offsets this hold adds, before any offset
 * changes. At the transcript's end a reply's box eases to where it rests like the rows do, so the
 * box that ends the transcript keeps its bottom on the end while a height engine eases its new
 * height in, and the rows inside it are placed against the box's offset.
 */
const placeRows = (transcript: Transcript, eased: number) => {
  const { rows, frames, atEnd } = transcript;
  const frameBottoms = frames.map(
    (frame) => frame.el.getBoundingClientRect().bottom - frame.offset,
  );
  const held = new Map(frames.map((frame) => [frame, atEnd ? boxShift(transcript, frame) : 0]));
  const heldOf = (row: Row) => held.get(row.within ?? row) ?? 0;
  const heights = rows.map((row) => row.el.getBoundingClientRect().height);
  const tops = rows.map(layoutTop);
  const lowest = transcriptEnd({
    rows: Math.max(...rows.map((row, i) => (tops[i] ?? 0) + (heights[i] ?? 0) + heldOf(row))),
    floor: floorOf(transcript.column),
  });
  const shift = atEnd ? transcript.lowest - lowest : 0;
  const framed = frames.map((frame, i) =>
    scrubTo(
      frame,
      rowOffset({
        from: frame.bottom,
        layout: frameBottoms[i] ?? 0,
        shift: shift + heldOf(frame),
        eased,
      }),
    ),
  );
  const moved = rows.map((row, i) => {
    const top = tops[i] ?? 0;
    const height = heights[i] ?? 0;
    const rowShift = shift + heldOf(row);
    const offset = atEnd
      ? rowOffset({ from: row.bottom, layout: top + height, shift: rowShift, eased })
      : rowOffset({ from: row.top, layout: top, shift: rowShift, eased });
    return scrubTo(row, offset - (row.within?.offset ?? 0));
  });

  return [...framed, ...moved].includes(true);
};

/**
 * Holds what the reader sees through a column rewrap and the height engines it sets off: a
 * transcript resting at its end keeps its end in place, one partway up keeps the reader's row in
 * place, and every row in view eases from where it sat to where it lands. Corrections run after
 * every frame's layout and resize callbacks, so no frame paints a row out of place, and stop
 * holding the reader's place once the reader scrolls it anywhere the hold did not. Measure before
 * the rewrap, then call `start` once it lands.
 */
export function holdReader(content: HTMLElement) {
  const transcripts = [...content.querySelectorAll<HTMLElement>(READING_COLUMN)].flatMap(
    (column) => {
      const transcript = readTranscript(column);
      return transcript === null || transcript.box.scrollHeight <= transcript.box.clientHeight
        ? []
        : [transcript];
    },
  );
  const anchoring = transcripts.map(({ box }) => box.style.overflowAnchor);
  for (const { box } of transcripts) box.style.overflowAnchor = "none";
  const restoreAnchoring = () => {
    transcripts.forEach(({ box }, i) => {
      box.style.overflowAnchor = anchoring[i] ?? "";
    });
  };
  let reading = false;
  const readerScrolls = () => {
    reading = true;
  };
  // At the end the hold only writes as it lands; the scroll view then follows the end itself.
  const tookOver = ({ atEnd, box, written }: Transcript) =>
    !atEnd &&
    readerScrolled({ written, top: box.scrollTop, max: box.scrollHeight - box.clientHeight });
  const noticeReader = () => {
    if (transcripts.some(tookOver)) reading = true;
  };
  for (const { box } of transcripts) {
    box.addEventListener("wheel", readerScrolls, { passive: true });
    box.addEventListener("touchstart", readerScrolls, { passive: true });
    box.addEventListener("scroll", noticeReader, { passive: true });
  }
  let eased = 0;
  let rested = 0;
  let frame: number | null = null;
  let observer: ResizeObserver | null = null;
  let startedAt = 0;

  const land = (transcript: Transcript) => {
    if (reading) return;
    if (transcript.atEnd) holdEnd(transcript);
    else anchorReader(transcript);
  };

  const stop = () => {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    observer?.disconnect();
    observer = null;
    for (const transcript of transcripts) {
      setMargin(transcript, 0);
      for (const row of [...transcript.frames, ...transcript.rows]) row.scrub?.cancel();
      transcript.box.removeEventListener("wheel", readerScrolls);
      transcript.box.removeEventListener("touchstart", readerScrolls);
      transcript.box.removeEventListener("scroll", noticeReader);
    }
    restoreAnchoring();
  };

  const update = () => {
    const moving = transcripts.map((transcript) => placeRows(transcript, eased));
    const settled =
      eased >= 1 && transcripts.every((t) => t.margin === 0) && !moving.includes(true);
    rested = settled ? rested + 1 : 0;
  };

  const tick = () => {
    frame = null;
    noticeReader();
    for (const transcript of transcripts) {
      if (transcript.atEnd) setMargin(transcript, releaseStep(transcript.margin));
      else if (!reading) anchorReader(transcript);
    }
    update();
    if (rested >= REST_UPDATES || performance.now() - startedAt > GIVE_UP_MS) {
      stop();
      return;
    }
    frame = requestAnimationFrame(tick);
  };

  const start = () => {
    if (transcripts.length === 0) {
      restoreAnchoring();
      return;
    }
    startedAt = performance.now();
    for (const transcript of transcripts) if (!awaitsEngine(transcript)) land(transcript);
    update();
    let first = true;
    observer = new ResizeObserver(() => {
      if (first) for (const transcript of transcripts) land(transcript);
      first = false;
      update();
    });
    for (const transcript of transcripts) observer.observe(transcript.column);
    frame = requestAnimationFrame(tick);
  };

  /**
   * Lands a rewrap in one commit: only the reader's place is kept, nothing eases. The scroll view
   * settles first, so the end it lands on is past any room the rewrap filled, not before it.
   */
  const startAtOnce = () => {
    for (const transcript of transcripts) {
      const { box } = transcript;
      box.dispatchEvent(new Event(SETTLE_END));
      if (transcript.atEnd) scrollTo(transcript, box.scrollHeight - box.clientHeight);
      else anchorReader(transcript);
    }
    requestAnimationFrame(stop);
  };

  return {
    start,
    startAtOnce,
    ease: (progress: number) => {
      eased = Math.min(1, Math.max(eased, progress));
    },
    stop,
  };
}
