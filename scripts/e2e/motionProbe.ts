export const TRANSCRIPT_SCROLLER = "[data-transcript-scroller]";

const TRACKED = [
  "article[data-turn-id]",
  "article[data-turn-id] .response-prose > *",
  "[data-crew-row]",
  "[data-crew-row] li",
  "[data-work-row]",
  "[data-bot-tail]",
  "[data-bot-tail] > *",
  "[data-crew-rail]",
  "[data-crew-rail] li",
  "form:has([data-composer-input])",
  'form button[aria-label="Send message"]',
  'form button[aria-label="Stop running turn"]',
].join(", ");

/**
 * Samples every animation frame and counts what a person sees as a jolt: an element or the
 * transcript that moves in one isolated frame, and an element that appears or leaves at full
 * opacity with no animation, height reveal, or transform running.
 */
export const MOTION_PROBE = `(() => {
  const SCROLLER = ${JSON.stringify(TRANSCRIPT_SCROLLER)};
  const TRACKED = ${JSON.stringify(TRACKED)};
  const JUMP_PX = 8;
  const SCROLL_JUMP_PX = 24;
  const MIN_AREA = 200;
  const describe = (el) => {
    const marks = [...el.attributes].filter((a) => a.name.startsWith("data-") || a.name === "aria-label" || a.name === "role").map((a) => a.value ? a.name + "=" + a.value.slice(0, 24) : a.name);
    return (el.tagName.toLowerCase() + (marks.length ? "[" + marks.join(" ") + "]" : "") + " " + (el.textContent ?? "").trim().slice(0, 40)).trim();
  };
  const inMotion = (el) => {
    let opacity = 1;
    for (let node = el; node && node !== document.body; node = node.parentElement) {
      const style = getComputedStyle(node);
      opacity *= Number(style.opacity);
      if (node.getAnimations().some((a) => a.playState === "running")) return true;
      if (style.transform !== "none" && node.style.transform !== "") return true;
      if (style.overflow !== "visible" && node.style.height !== "" && node.scrollHeight - node.clientHeight > 1) return true;
    }
    return opacity < 0.95;
  };
  const visible = (el) => {
    if (!el.isConnected) return false;
    if (getComputedStyle(el).visibility === "hidden") return false;
    const r = el.getBoundingClientRect();
    return r.width * r.height >= MIN_AREA && r.height >= 8 && r.bottom > 0 && r.top < innerHeight;
  };
  const state = { frames: 0, jumps: [], scrolls: [], adds: [], removes: [], running: true };
  const history = new Map();
  let scrollHistory = [];
  const position = (el, scroller) => {
    const r = el.getBoundingClientRect();
    if (scroller && scroller.contains(el)) return r.top - scroller.getBoundingClientRect().top + scroller.scrollTop;
    return r.top;
  };
  const isolated = (deltas, limit) => {
    if (deltas.length < 3) return false;
    const [before, now, after] = deltas.slice(-3);
    return Math.abs(now) > limit && Math.abs(before) < 1 && Math.abs(after) < 1;
  };
  const pendingAdds = new Set();
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node.nodeType !== 1) continue;
        pendingAdds.add({ el: node, early: inMotion(node), at: performance.now() });
      }
      for (const node of record.removedNodes) {
        if (node.nodeType !== 1) continue;
        const seen = history.get(node);
        if (seen && seen.shown && !seen.moving) state.removes.push(seen.label);
        for (const child of node.querySelectorAll?.(TRACKED) ?? []) {
          const inner = history.get(child);
          if (inner && inner.shown && !inner.moving && !(seen && seen.shown)) state.removes.push(inner.label);
        }
      }
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  const tick = () => {
    if (!state.running) return;
    state.frames += 1;
    const scroller = document.querySelector(SCROLLER);
    for (const add of pendingAdds) {
      pendingAdds.delete(add);
      const el = add.el;
      if (!visible(el)) continue;
      // A mood change redraws the eyes inside an existing face without adding a transcript row.
      if (el instanceof SVGElement && el.closest(".bot-identicon")) continue;
      if (![...pendingAdds].every((other) => !other.el.contains(el) || other.el === el)) continue;
      const tracked = el.matches(TRACKED) || el.querySelector(TRACKED);
      if (!tracked && !(scroller && scroller.contains(el))) continue;
      if (!add.early && !inMotion(el)) state.adds.push(describe(el));
    }
    if (scroller) {
      scrollHistory.push(scroller.scrollTop);
      if (scrollHistory.length > 4) scrollHistory = scrollHistory.slice(-4);
      const deltas = scrollHistory.slice(1).map((v, i) => v - scrollHistory[i]);
      if (isolated(deltas, SCROLL_JUMP_PX)) state.scrolls.push(Math.round(deltas.at(-2)));
    }
    const seenNow = new Set();
    for (const el of document.querySelectorAll(TRACKED)) {
      seenNow.add(el);
      const y = position(el, scroller);
      const entry = history.get(el) ?? { ys: [], label: describe(el), shown: false, moving: false };
      entry.ys.push(y);
      if (entry.ys.length > 4) entry.ys = entry.ys.slice(-4);
      entry.shown = visible(el);
      entry.moving = inMotion(el);
      const deltas = entry.ys.slice(1).map((v, i) => v - entry.ys[i]);
      if (entry.shown && isolated(deltas, JUMP_PX)) state.jumps.push(entry.label + " Δ" + Math.round(deltas.at(-2)));
      history.set(el, entry);
    }
    for (const el of history.keys()) if (!seenNow.has(el) && el.isConnected) history.delete(el);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  window.__motionProbe = {
    stop: () => {
      state.running = false;
      observer.disconnect();
      return {
        frames: state.frames,
        jumps: state.jumps,
        scrolls: state.scrolls,
        adds: state.adds,
        removes: state.removes,
      };
    },
  };
})()`;
