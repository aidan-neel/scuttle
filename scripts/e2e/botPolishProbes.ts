/**
 * In-page probes for the bot view's faces and rows. Each is an expression for `page.eval`.
 *
 * `ALIGN` measures a face against the text beside it: the centre of the face and the
 * midline of the text's capitals, found from the text's baseline and the font's cap height.
 */
export const ALIGN_HELPER = `
window.__align = (face, text) => {
  if (!face || !text) return null;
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
  const faceMid = box.top + box.height / 2;
  const round = (value) => Math.round(value * 100) / 100;
  return {
    text: node.textContent.trim().slice(0, 32),
    faceMid: round(faceMid),
    capMid: round(capMid),
    xMid: round(xMid),
    offset: round(faceMid - capMid),
    faceSize: round(box.height),
    faceRect: { x: box.left, y: box.top, width: box.width, height: box.height },
    textRect: { x: line.left, y: line.top, width: line.width, height: line.height },
  };
};
`;

const FACE = ".bot-identicon, span[aria-hidden]:has(> svg[shape-rendering])";

/** How each worker's face sits beside its name, in the given rows. */
export const workerAligns = (rowSelector: string, textSelector: string) =>
  `[...document.querySelectorAll(${JSON.stringify(rowSelector)})].map((row) =>
    window.__align(row.querySelector(${JSON.stringify(FACE)}), row.querySelector(${JSON.stringify(textSelector)})))`;

/** Live clocks in the transcript: the work row's and the crew row's. */
export const LIVE_CLOCKS = `document.querySelectorAll('[data-reading-column] :is([data-work-live], [data-crew-clock])').length`;

/** Faces on any turn's work row: a thread shows none beside its turns. */
export const WORK_ROW_FACES = `document.querySelectorAll("[data-work-row] .bot-identicon").length`;

/** Faces that still draw a ring, and any animation running on a face. */
export const FACE_MOTION = `(() => {
  const faces = [...document.querySelectorAll(${JSON.stringify(FACE)})].filter((face) => face.closest("[data-reading-column]"));
  const ringed = faces
    .map((face) => getComputedStyle(face))
    .filter((style) => parseFloat(style.borderTopWidth) > 0 || style.boxShadow !== "none").length;
  const moving = faces.flatMap((face) =>
    face.getAnimations({ subtree: true }).map((animation) => animation.animationName ?? "transition"),
  );
  return { faces: faces.length, ringed, moving };
})()`;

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
