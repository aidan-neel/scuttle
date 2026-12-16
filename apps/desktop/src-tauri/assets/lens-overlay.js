"use strict";

const lens = window.scuttleLens;
const find = (selector) => document.querySelector(selector);
const main = find("main");
const stage = find("#stage");
const image = find("img");
const editor = find("#editor");
const note = find("textarea");
const dimensions = find("#dimensions");
const alertBox = find('[role="alert"]');
const clamp = (value, min, max) => Math.max(min, Math.min(value, max));
let session = null;
let boxes = [];
let active = null;
let drag = null;
let revision = 0;

function context(separator) {
  const app = session.appName.trim();
  const title = session.windowTitle.trim();

  if (!app) return title;
  if (!title || app.toLowerCase() === title.toLowerCase()) return app;

  return app + separator + title;
}

function position(node, left, top, width, height) {
  node.style.left = left + "px";
  node.style.top = top + "px";
  if (width !== undefined) node.style.width = width + "px";
  if (height !== undefined) node.style.height = height + "px";
}

function layout() {
  if (!session) return;

  const { monitorBounds: screen, windowBounds: win, imageWidth, imageHeight } = session;
  const scale = screen?.scaleFactor;
  if (
    win &&
    scale > 0 &&
    Math.abs(innerWidth - screen.width / scale) <= 2 &&
    Math.abs(innerHeight - screen.height / scale) <= 2
  ) {
    position(
      stage,
      (win.x - screen.x) / scale,
      (win.y - screen.y) / scale,
      win.width / scale,
      win.height / scale,
    );
  } else {
    const available = Math.max(120, innerHeight - 116);
    const fit = Math.min(1, Math.max(120, innerWidth - 56) / imageWidth, available / imageHeight);
    const width = imageWidth * fit;
    const height = imageHeight * fit;
    position(stage, (innerWidth - width) / 2, 28 + (available - height) / 2, width, height);
  }

  placeNotes();
}

function placeNote(node, box, rect, avoid) {
  const left = rect.left + box.x * rect.width;
  const top = rect.top + box.y * rect.height;
  const right = left + box.width * rect.width;
  const bottom = top + box.height * rect.height;
  const width = node.offsetWidth;
  const height = node.offsetHeight;
  const maxX = innerWidth - width - 8;
  const maxY = innerHeight - height - 68;
  const x = clamp(left, 8, maxX);
  const y = clamp(top, 8, maxY);
  const options = [
    [x, bottom + 10],
    [x, top - height - 10],
    [right + 10, y],
    [left - width - 10, y],
  ];

  for (const [a, b] of options) {
    if (a < 8 || b < 8 || a > maxX || b > maxY) continue;
    if (
      avoid &&
      a < avoid.right &&
      a + width > avoid.left &&
      b < avoid.bottom &&
      b + height > avoid.top
    ) {
      continue;
    }

    position(node, a, b);
    return;
  }

  position(node, x, clamp(bottom + 10, 8, maxY));
}

function placeNotes() {
  const rect = stage.getBoundingClientRect();
  if (active) {
    note.style.height = "auto";
    note.style.height = note.scrollHeight + "px";
    placeNote(editor, active, rect);
  }

  const avoid = active && editor.getBoundingClientRect();
  for (const tag of find("#tags").children) {
    placeNote(tag, boxes[tag.dataset.position], rect, avoid);
  }
}

function remove(box) {
  boxes = boxes.filter((item) => item !== box);
  render(active === box ? null : active);
}

function createSelection(box) {
  const frame = find("#selection").content.firstElementChild.cloneNode(true);
  const hole = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  find("#boxes").append(frame);
  find("#cutouts").append(hole);

  if (!box) frame.classList.add("drag");
  else {
    frame.classList.toggle("active", box === active);
    frame.dataset.position = box.index - 1;
    frame.querySelector(".badge").textContent = box.index;
    const button = frame.querySelector("button");
    button.setAttribute("aria-label", "Remove box " + box.index);
    button.onclick = () => remove(box);
  }

  return (rect) => {
    for (const [key, prop] of [
      ["x", "left"],
      ["y", "top"],
      ["width", "width"],
      ["height", "height"],
    ]) {
      frame.style[prop] = rect[key] * 100 + "%";
      hole.setAttribute(key, rect[key]);
    }
  };
}

function render(selected) {
  active = selected;
  find("#boxes").replaceChildren();
  find("#cutouts").replaceChildren();
  find("#tags").replaceChildren();

  const count = boxes.length;
  const label = count === 1 ? "1 box" : count + " boxes";
  find("#count").textContent = count ? label : "Drag to box";

  for (const [i, box] of boxes.entries()) {
    box.index = i + 1;
    const draw = createSelection(box);
    draw(box);
    if (box === active || !box.note.trim()) continue;

    const tag = find("#tag").content.firstElementChild.cloneNode(true);
    tag.dataset.position = i;
    tag.setAttribute("aria-label", "Edit note for box " + box.index);
    tag.firstElementChild.textContent = box.index;
    tag.lastElementChild.textContent = tag.title = box.note.trim();
    tag.onclick = () => render(box);
    find("#tags").append(tag);
  }

  editor.hidden = !active;
  note.value = active?.note ?? "";
  if (active) {
    find("#editor .index").textContent = active.index;
    find("#remove").setAttribute("aria-label", "Remove box " + active.index);
    note.setAttribute("aria-label", "Note for box " + active.index);
    note.focus({ preventScroll: true });
  } else {
    note.blur();
  }

  placeNotes();
}

note.oninput = () => {
  active.note = note.value;
  placeNotes();
};

stage.onpointerdown = (event) => {
  if (drag || event.button !== 0 || event.target.closest("button")) return;
  event.preventDefault();
  stage.setPointerCapture(event.pointerId);
  const hit = boxes[event.target.closest(".box")?.dataset.position];
  render(null);
  drag = {
    id: event.pointerId,
    x: event.clientX,
    y: event.clientY,
    hit,
    draw: createSelection(null),
  };
  drag.draw(selectionRect(event));
};

function selectionRect(event) {
  const rect = stage.getBoundingClientRect();
  const x = clamp(event.clientX, rect.left, rect.right);
  const y = clamp(event.clientY, rect.top, rect.bottom);

  return {
    x: (Math.min(x, drag.x) - rect.left) / rect.width,
    y: (Math.min(y, drag.y) - rect.top) / rect.height,
    width: Math.abs(x - drag.x) / rect.width,
    height: Math.abs(y - drag.y) / rect.height,
  };
}

stage.onpointermove = (event) => {
  if (drag?.id !== event.pointerId) return;

  const rect = selectionRect(event);
  drag.draw(rect);
  const width = Math.round(rect.width * session.imageWidth);
  const height = Math.round(rect.height * session.imageHeight);
  dimensions.textContent = width + " × " + height;
  dimensions.hidden = false;
  position(
    dimensions,
    clamp((rect.x + rect.width) * stage.clientWidth + 8, 0, stage.clientWidth - 100),
    clamp((rect.y + rect.height) * stage.clientHeight + 8, 0, stage.clientHeight - 26),
  );
};

function endDrag(selected = null) {
  if (stage.hasPointerCapture(drag.id)) stage.releasePointerCapture(drag.id);
  drag = null;
  dimensions.hidden = true;
  render(selected);
}

stage.onpointerup = (event) => {
  if (drag?.id !== event.pointerId) return;

  const rect = selectionRect(event);
  if (rect.width * stage.clientWidth < 10 || rect.height * stage.clientHeight < 10) {
    endDrag(drag.hit);
    return;
  }

  const box = { ...rect, id: crypto.randomUUID?.() ?? "lens-box-" + Date.now(), note: "" };
  boxes.push(box);
  endDrag(box);
};

stage.onlostpointercapture = stage.onpointercancel = (event) => {
  if (drag?.id === event.pointerId) endDrag();
};

function annotatedPng() {
  const HALO = "rgba(0, 0, 0, 0.72)";
  const width = session.imageWidth;
  const height = session.imageHeight;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (ctx === null) throw new Error("Canvas rendering is unavailable.");
  ctx.drawImage(image, 0, 0, width, height);

  const unit = Math.max(1, Math.min(width, height) / 1080);
  const hairline = Math.round(unit);
  const handle = 6 * hairline;
  const fontSize = Math.round(12 * unit);
  const badgeHeight = Math.round(20 * unit);
  const inset = Math.round(7 * unit);
  ctx.font = `700 ${fontSize}px Inter, system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  for (const box of boxes) {
    const left = clamp(Math.round(box.x * width), 0, width);
    const top = clamp(Math.round(box.y * height), 0, height);
    const right = clamp(Math.round((box.x + box.width) * width), left, width);
    const bottom = clamp(Math.round((box.y + box.height) * height), top, height);

    ctx.beginPath();
    ctx.rect(left, top, right - left, bottom - top);
    ctx.strokeStyle = HALO;
    ctx.lineWidth = 4 * hairline;
    ctx.stroke();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.96)";
    ctx.lineWidth = 2 * hairline;
    ctx.stroke();

    ctx.beginPath();
    for (const x of [left, right]) {
      for (const y of [top, bottom]) {
        ctx.rect(x - handle / 2, y - handle / 2, handle, handle);
      }
    }

    ctx.strokeStyle = HALO;
    ctx.stroke();
    ctx.fillStyle = "white";
    ctx.fill();

    const label = String(box.index);
    const badgeWidth = Math.max(badgeHeight, Math.ceil(ctx.measureText(label).width + 10 * unit));
    const badgeLeft = clamp(left + inset, hairline, width - badgeWidth - hairline);
    const badgeTop = clamp(top + inset, hairline, height - badgeHeight - hairline);

    ctx.beginPath();
    ctx.roundRect(badgeLeft, badgeTop, badgeWidth, badgeHeight, 5 * unit);
    ctx.fillStyle = "rgba(24, 24, 27, 0.92)";
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.9)";
    ctx.lineWidth = hairline;
    ctx.stroke();

    ctx.fillStyle = "white";
    ctx.fillText(label, badgeLeft + badgeWidth / 2, badgeTop + badgeHeight / 2 + fontSize * 0.04);
  }

  return canvas.toDataURL("image/png").split(",")[1];
}

function promptText() {
  const label = context(" — ");
  const header = label ? "[Lens: " + label + "]" : "";
  const notes = boxes.map((box) => box.index + ". " + (box.note.trim() || "(highlighted region)"));

  return [header, notes.join("\n")].filter(Boolean).join("\n\n") || "Captured screenshot.";
}

function clear() {
  revision++;
  session = null;
  boxes = [];
  main.hidden = true;
  if (drag) endDrag();
  else render(null);
  image.removeAttribute("src");
  alertBox.hidden = true;
  alertBox.textContent = "";
  find("#context").textContent = find("#context").title = "";
  find("#title").textContent = find("#title").title = "";
}

function showError(error) {
  alertBox.textContent = String(error);
  alertBox.hidden = false;
}

async function submit() {
  if (!session || session.targetThreadId === null || drag || !image.naturalWidth) return;

  const { sessionId, appName, windowTitle, targetThreadId } = session;
  const capture = session;
  let imageBase64;
  try {
    imageBase64 = annotatedPng();
  } catch (error) {
    showError(error);
    return;
  }

  const payload = {
    sessionId,
    appName,
    windowTitle,
    targetThreadId,
    boxes,
    imageBase64,
    mimeType: "image/png",
    prompt: promptText(),
  };

  clear();
  const sent = revision;
  try {
    await lens.submit(payload);
  } catch (error) {
    if (sent !== revision) return;
    await openSession(capture);
    if (session !== capture) return;

    boxes = payload.boxes;
    render(null);
    showError(error);
  }
}

function cancel() {
  clear();
  lens.cancel();
}

find("#send").onclick = find("#enter").onclick = submit;
find("#close").onclick = cancel;
find("#remove").onclick = () => remove(active);
window.addEventListener("resize", layout);
window.addEventListener("keydown", (event) => {
  if (event.isComposing || event.defaultPrevented || !session) return;

  if (event.key === "Escape") {
    event.preventDefault();
    if (drag) endDrag();
    else cancel();
    return;
  }

  if (event.key === "Enter" && !event.shiftKey && !event.target.closest("button")) {
    event.preventDefault();
    void submit();
    return;
  }

  if (
    (event.ctrlKey || event.metaKey) &&
    !event.shiftKey &&
    !event.altKey &&
    event.key.toLowerCase() === "z" &&
    document.activeElement !== note &&
    !drag &&
    boxes.length
  ) {
    event.preventDefault();
    remove(boxes.at(-1));
  }
});

async function openSession(next) {
  if (next && session?.sessionId === next.sessionId) return;
  clear();
  if (!next) return;

  session = next;
  const disabled = next.targetThreadId === null;
  find("#send").disabled = find("#enter").disabled = disabled;
  find("#warning").hidden = !disabled;
  find("#thread").hidden = disabled;
  find("#title").textContent = find("#title").title = next.targetThreadTitle ?? "Open thread";
  find("#context").textContent = find("#context").title = context(" · ") || "Screen capture";
  image.src = "data:image/png;base64," + next.imageBase64;

  try {
    await image.decode();
  } catch {
    if (session !== next) return;
    showError("Could not load the screenshot. Press Esc and capture the window again.");
    find("#send").disabled = find("#enter").disabled = true;
  }

  if (session !== next) return;
  main.hidden = false;
  layout();
  lens.ready(next.sessionId);
}

lens.onSession(openSession);
lens.getSession().then((initial) => {
  if (!revision) void openSession(initial);
});
