"use strict";

const lens = window.scuttleLens;
const { clamp, context, annotatedPng, promptText } = window.scuttleLensExport;
const find = (selector) => document.querySelector(selector);
const main = find("main");
const stage = find("#stage");
const image = find("#backdrop");
const cutouts = find("#cutouts");
const editor = find("#editor");
const note = find("textarea");
const dimensions = find("#dimensions");
const alertBox = find('[role="alert"]');
let session = null;
let boxes = [];
let active = null;
let drag = null;
let revision = 0;
let submitting = false;

function position(node, left, top) {
  node.style.left = left + "px";
  node.style.top = top + "px";
}

function layout({ x, y, width, height }) {
  stage.style.left = x * 100 + "%";
  stage.style.top = y * 100 + "%";
  stage.style.width = width * 100 + "%";
  stage.style.height = height * 100 + "%";
  cutouts.setAttribute("transform", `translate(${x} ${y}) scale(${width} ${height})`);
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

function cutout() {
  const hole = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  cutouts.append(hole);
  return hole;
}

function createSelection(box) {
  const frame = find("#selection").content.firstElementChild.cloneNode(true);
  find("#boxes").append(frame);
  if (!box && !boxes.length) cutouts.replaceChildren();
  const hole = cutout();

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
  cutouts.replaceChildren();
  if (!boxes.length) {
    const hole = cutout();
    hole.setAttribute("width", 1);
    hole.setAttribute("height", 1);
  }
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
  if (submitting || drag || event.button !== 0 || event.target.closest("button")) return;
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
  const width = Math.round(rect.width * session.cropWidth);
  const height = Math.round(rect.height * session.cropHeight);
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

function clear() {
  revision++;
  session = null;
  submitting = false;
  boxes = [];
  main.hidden = true;
  if (drag) endDrag();
  else render(null);
  image.onload = null;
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
  if (submitting || !session || drag || main.hidden) return;

  const current = session;
  const { sessionId, appName, windowTitle, targetThreadId } = current;
  submitting = true;
  try {
    await lens.submit({
      sessionId,
      appName,
      windowTitle,
      targetThreadId,
      boxes,
      imageBase64: annotatedPng(image, current, boxes),
      mimeType: "image/png",
      prompt: promptText(current, boxes),
    });
    if (session === current) clear();
  } catch (error) {
    if (session !== current) return;
    submitting = false;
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
window.addEventListener("resize", placeNotes);
window.addEventListener("keydown", (event) => {
  if (event.isComposing || event.defaultPrevented || submitting || !session) return;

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
    event.shiftKey ||
    event.altKey ||
    !(event.ctrlKey || event.metaKey) ||
    event.key.toLowerCase() !== "z"
  )
    return;

  const editing = document.activeElement === note;
  if (!drag && editing && note.value.length) return;

  event.preventDefault();
  if (!drag && !boxes.length) return;

  event.stopPropagation();
  if (drag) endDrag();
  else remove(editing && active ? active : boxes.at(-1));
});

function openSession(next) {
  if (next && session?.sessionId === next.sessionId) return;
  clear();
  if (!next) return;

  session = next;
  const composer = next.targetThreadId === null;
  const action = composer ? "Add to composer" : "Send";
  find("#action").textContent = action;
  find("#enter").setAttribute("aria-label", composer ? action : "Send capture");
  find("#title").textContent = find("#title").title = composer
    ? "New thread"
    : (next.targetThreadTitle ?? "Open thread");
  find("#context").textContent = find("#context").title = context(next, " · ") || "Screen capture";

  image.onload = async () => {
    try {
      await image.decode();
    } catch {
      return;
    }

    if (session !== next) return;
    main.hidden = false;
    layout(next.crop);
    lens.ready(next.sessionId);
  };
  image.src = next.imageUrl;
}

lens.onSession(openSession);
lens.getSession().then((initial) => {
  if (!revision) void openSession(initial);
});
