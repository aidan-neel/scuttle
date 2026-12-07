/**
 * In-page probes for the bot view's faces and rows. Each is an expression for `page.eval`.
 *
 * `ALIGN` measures a face against the text beside it: the centre of the face's painted body and the
 * midline of the text's capitals, found from the text's baseline and the font's cap height.
 */
export const ALIGN_HELPER = `
window.__align = (face, text) => {
  if (!face || !text) return null;
  const body = face.querySelector(".bi-body") ?? face;
  const painted = body.getBoundingClientRect();
  const box = face.getBoundingClientRect();
  const walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => (node.textContent.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP),
  });
  const node = walker.nextNode();
  if (!node) return null;
  const range = document.createRange();
  range.selectNodeContents(node);
  const line = range.getClientRects()[0];
  const style = getComputedStyle(node.parentElement);
  const pen = document.createElement("canvas").getContext("2d");
  pen.font = style.fontWeight + " " + style.fontSize + " " + style.fontFamily;
  const metrics = pen.measureText(node.textContent);
  const baseline = line.top + metrics.fontBoundingBoxAscent;
  const capMid = baseline - pen.measureText("H").actualBoundingBoxAscent / 2;
  const xMid = baseline - pen.measureText("x").actualBoundingBoxAscent / 2;
  const faceMid = painted.top + painted.height / 2;
  const round = (value) => Math.round(value * 100) / 100;
  return {
    text: node.textContent.trim().slice(0, 32),
    faceMid: round(faceMid),
    boxMid: round(box.top + box.height / 2),
    capMid: round(capMid),
    xMid: round(xMid),
    offset: round(faceMid - capMid),
    faceSize: round(box.height),
    faceRect: { x: box.left, y: box.top, width: box.width, height: box.height },
    textRect: { x: line.left, y: line.top, width: line.width, height: line.height },
  };
};
`;

/** The Lead's lit face: one sits on the newest turn's work row. */
const LEAD_FACE = `([...document.querySelectorAll("[data-lead-slot]:not([data-leaving])")].find((node) => {
  const box = node.getBoundingClientRect();
  return box.width > 0 && Number(getComputedStyle(node).opacity) > 0.5;
})?.querySelector(".bot-identicon") ?? null)`;

/** The Lead's face measured against the text of the work row it sits on. */
export const LEAD_ROW_ALIGN = `window.__align(${LEAD_FACE}, ${LEAD_FACE}?.closest("[data-work-row]")?.querySelector("button") ?? null)`;

/** Every inline worker face beside its name, in the given rows. */
export const workerAligns = (rowSelector: string, textSelector: string) =>
  `[...document.querySelectorAll(${JSON.stringify(rowSelector)})].map((row) =>
    window.__align(row.querySelector(".bot-identicon"), row.querySelector(${JSON.stringify(textSelector)})))`;

/** Live clocks in the transcript: the work row's and the crew row's. */
export const LIVE_CLOCKS = `document.querySelectorAll('[data-reading-column] :is([data-work-live], [data-crew-clock])').length`;

/** Lead faces in the transcript that are not fading out: exactly one marks where the face sits. */
export const LEAD_SLOTS = `document.querySelectorAll("[data-reading-column] [data-lead-slot]:not([data-leaving])").length`;

/** Face bodies that still draw a ring, and figure, eye or lid animations that move a face up or down. */
export const FACE_MOTION = `(() => {
  const keyframes = new Map();
  for (const sheet of document.styleSheets) {
    let rules = [];
    try { rules = [...sheet.cssRules]; } catch {}
    for (const rule of rules) if (rule instanceof CSSKeyframesRule) keyframes.set(rule.name, rule.cssText);
  }
  const faces = [...document.querySelectorAll("[data-reading-column] .bot-identicon")];
  const ringed = faces
    .map((face) => getComputedStyle(face.querySelector(".bi-body")))
    .filter((style) => style.stroke !== "none" && parseFloat(style.strokeWidth) > 0).length;
  const named = (face, part) => getComputedStyle(face.querySelector(part)).animationName;
  const moving = faces.flatMap((face) => [
    [named(face, ".bi-figure"), /translate/],
    [named(face, ".bi-gaze"), /translate(Y|3d)\\(/],
    [named(face, ".bi-lids"), /translate(Y|3d)\\(/],
  ])
    .filter(([name, rule]) => name !== "none" && rule.test(keyframes.get(name) ?? ""))
    .map(([name]) => name);
  return { faces: faces.length, ringed, moving };
})()`;

/** Inline faces that overlap their neighbours in each face group. */
export const OVERLAPS = `[...document.querySelectorAll("[data-crew-row]")].flatMap((row) => {
  const boxes = [...row.querySelectorAll(":is([data-crew-name], [data-face-row]) .bot-identicon")]
    .map((face) => face.getBoundingClientRect())
    .filter((box) => box.width > 0);
  return boxes.slice(1).filter((box, index) => box.left < boxes[index].right - 0.5).length;
}).reduce((sum, count) => sum + count, 0)`;

/** How far an element's centre sits from the reading column's centre, in whole px. */
export const centreOffset = (selector: string) => `(() => {
  const node = document.querySelector(${JSON.stringify(selector)});
  const column = document.querySelector("[data-reading-column]");
  if (!node || !column) return null;
  const box = node.getBoundingClientRect();
  const lane = column.getBoundingClientRect();
  // CDP cannot return -0, which a centre a hair left of the column's rounds to.
  return Math.round(box.left + box.width / 2 - (lane.left + lane.width / 2)) || 0;
})()`;

/** Where the Lead's lit face sits: x from the reading column's left edge, y from its turn's top. */
export const LEAD_SPOT = `(() => {
  const face = ${LEAD_FACE}?.closest("[data-lead-slot]");
  const column = document.querySelector("[data-reading-column]");
  if (!face || !column) return null;
  const at = face.getBoundingClientRect();
  const turn = face.closest("article[data-turn-id]");
  return {
    turnId: turn.dataset.turnId,
    x: Math.round(at.left - column.getBoundingClientRect().left),
    y: Math.round(at.top - turn.getBoundingClientRect().top),
  };
})()`;

/** Whether every named worker in the selected row is painted in the input blue. */
export const namesInInputBlue = (selector: string) => `(() => {
  const names = [...document.querySelectorAll(${JSON.stringify(selector)})];
  const probe = document.createElement("span");
  probe.style.color = "var(--color-input)";
  document.body.append(probe);
  const blue = getComputedStyle(probe).color;
  probe.remove();
  return { count: names.length, blue: names.length > 0 && names.every((name) => getComputedStyle(name).color === blue) };
})()`;

export const WORK_ROW_STYLE = `(() => {
  const button = document.querySelector('[data-work-row] button');
  if (!button) return null;
  const style = getComputedStyle(button);
  return {
    weight: style.fontWeight,
    size: style.fontSize,
    spinner: button.closest('[data-work-row]').querySelector('svg[aria-label="Working"]') !== null,
  };
})()`;
