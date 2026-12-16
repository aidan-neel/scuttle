(function installLensExport() {
  "use strict";

  const clamp = (value, min, max) => Math.max(min, Math.min(value, max));

  function context(session, separator) {
    const app = session.appName.trim();
    const title = session.windowTitle.trim();

    if (!app) return title;
    if (!title || app.toLowerCase() === title.toLowerCase()) return app;

    return app + separator + title;
  }

  function annotatedPng(image, session, boxes) {
    const HALO = "rgba(0, 0, 0, 0.72)";
    const width = session.cropWidth;
    const height = session.cropHeight;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (ctx === null) throw new Error("Canvas rendering is unavailable.");
    const sx = Math.round(session.crop.x * image.naturalWidth);
    const sy = Math.round(session.crop.y * image.naturalHeight);
    ctx.drawImage(image, sx, sy, width, height, 0, 0, width, height);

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

  function promptText(session, boxes) {
    const label = context(session, " — ");
    const header = label ? "[Lens: " + label + "]" : "";
    const notes = boxes.map(
      (box) => box.index + ". " + (box.note.trim() || "(highlighted region)"),
    );

    return [header, notes.join("\n")].filter(Boolean).join("\n\n") || "Captured screenshot.";
  }

  window.scuttleLensExport = Object.freeze({ clamp, context, annotatedPng, promptText });
})();
