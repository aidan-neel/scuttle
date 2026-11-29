import type { VoiceHudState } from "@scuttle/contracts";

export const buildVoiceHudHtml = (initialState: VoiceHudState = { phase: "idle" }): string => {
  const serializedInitial = JSON.stringify(initialState).replaceAll("<", "\\u003c");
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; }
  html, body {
    margin: 0; padding: 0; width: 100%; height: 100%;
    background: transparent; overflow: hidden; user-select: none;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif;
  }
  body { display: flex; align-items: center; justify-content: center; padding: 4px; }
  .pill {
    width: 100%; height: 46px; border-radius: 9999px;
    background: rgba(15, 17, 23, 0.92);
    border: 1px solid rgba(255, 255, 255, 0.14);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
    backdrop-filter: blur(18px);
    display: flex; align-items: center; gap: 10px; padding: 0 14px;
    color: #f3f4f6;
  }
  .status { width: 16px; height: 16px; flex: 0 0 16px; display: flex; align-items: center; justify-content: center; }
  .dot-rec {
    width: 10px; height: 10px; border-radius: 9999px; background: #ef4444;
    box-shadow: 0 0 0 0 rgba(239, 68, 68, 0.6); animation: pulse 1.2s ease-in-out infinite;
  }
  .spinner {
    width: 13px; height: 13px; border-radius: 9999px;
    border: 2px solid rgba(245, 158, 11, 0.25); border-top-color: #f59e0b;
    animation: spin 0.8s linear infinite;
  }
  .badge {
    flex: 0 0 auto; font-size: 11px; font-weight: 600; line-height: 1;
    padding: 4px 7px; border-radius: 9999px;
    background: rgba(99, 102, 241, 0.22); color: #c7d2fe;
    border: 1px solid rgba(129, 140, 248, 0.35); display: none;
  }
  .label {
    flex: 1 1 auto; min-width: 0; font-size: 12.5px; font-weight: 500;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: #e5e7eb;
  }
  .bars { display: none; align-items: center; gap: 2.5px; height: 18px; flex: 0 0 auto; }
  .bar {
    width: 2.5px; height: 4px; border-radius: 9999px;
    background: #f87171; transition: height 75ms ease-out;
  }
  .timer {
    flex: 0 0 auto; font-size: 11px; font-variant-numeric: tabular-nums;
    color: rgba(229, 231, 235, 0.65); display: none;
  }
  @keyframes pulse { 0%, 100% { transform: scale(0.92); opacity: 0.9; } 50% { transform: scale(1.14); opacity: 1; } }
  @keyframes spin { to { transform: rotate(360deg); } }
</style>
</head>
<body>
  <div class="pill">
    <div id="status" class="status"></div>
    <span id="skill" class="badge"></span>
    <span id="label" class="label"></span>
    <div id="bars" class="bars">
      <div class="bar"></div><div class="bar"></div><div class="bar"></div><div class="bar"></div><div class="bar"></div>
    </div>
    <span id="timer" class="timer"></span>
  </div>
  <script>
    const statusEl = document.getElementById("status");
    const skillEl = document.getElementById("skill");
    const labelEl = document.getElementById("label");
    const barsEl = document.getElementById("bars");
    const barEls = Array.from(barsEl.children);
    const timerEl = document.getElementById("timer");
    const DEFAULTS = {
      idle: "",
      preparing: "Preparing mic...",
      recording: "Listening...",
      transcribing: "Transcribing...",
      inserted: "Inserted",
      error: "Dictation failed",
    };
    const WEIGHTS = [0.55, 0.85, 1.0, 0.8, 0.5];
    const fmt = (ms) => {
      const total = Math.max(0, Math.floor(ms / 1000));
      const m = Math.floor(total / 60);
      const s = total % 60;
      return m + ":" + String(s).padStart(2, "0");
    };
    window.__updateVoiceHud = (state) => {
      if (!state || typeof state !== "object") return;
      const phase = state.phase || "idle";
      if (phase === "recording") {
        statusEl.innerHTML = '<div class="dot-rec"></div>';
      } else if (phase === "preparing" || phase === "transcribing") {
        statusEl.innerHTML = '<div class="spinner"></div>';
      } else if (phase === "inserted") {
        statusEl.innerHTML = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M3.5 8.5L6.5 11.5L12.5 4.5" stroke="#10b981" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      } else if (phase === "error") {
        statusEl.innerHTML = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M4.5 4.5L11.5 11.5M11.5 4.5L4.5 11.5" stroke="#ef4444" stroke-width="2" stroke-linecap="round"/></svg>';
      } else {
        statusEl.innerHTML = "";
      }
      const skill = typeof state.skillLabel === "string" ? state.skillLabel.trim() : "";
      if (skill.length > 0) {
        skillEl.textContent = skill;
        skillEl.style.display = "inline-flex";
      } else {
        skillEl.style.display = "none";
      }
      const text = (typeof state.preview === "string" && state.preview.trim())
        || (typeof state.detail === "string" && state.detail.trim())
        || DEFAULTS[phase] || "";
      labelEl.textContent = text;
      labelEl.style.color = phase === "error" ? "#fca5a5" : "#e5e7eb";
      if (phase === "recording") {
        const lvl = typeof state.level === "number" && Number.isFinite(state.level)
          ? Math.max(0, Math.min(1, state.level)) : 0.1;
        barsEl.style.display = "flex";
        barEls.forEach((bar, i) => {
          const h = Math.round(4 + Math.min(1, lvl * WEIGHTS[i] * 1.25) * 14);
          bar.style.height = h + "px";
        });
      } else {
        barsEl.style.display = "none";
      }
      if (typeof state.elapsedMs === "number" && Number.isFinite(state.elapsedMs) && phase !== "inserted" && phase !== "error") {
        timerEl.textContent = fmt(state.elapsedMs);
        timerEl.style.display = "inline";
      } else {
        timerEl.style.display = "none";
      }
    };
    window.__updateVoiceHud(${serializedInitial});
  </script>
</body>
</html>`;
};
