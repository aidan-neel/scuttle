import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "@/App";
import type { HorizonRendererPreference } from "@/components/dither/DitherHorizon";
import { detectPlatform } from "@/lib/download";

import "@/styles/index.css";

const root = document.getElementById("root");
if (!root) {
  throw new Error("index.html needs a #root element for the Scuttle site to mount into.");
}

const renderer: HorizonRendererPreference =
  new URLSearchParams(window.location.search).get("renderer") === "canvas2d" ? "canvas2d" : "auto";

const clientHintPlatform = (): string | undefined => {
  const data: unknown = Reflect.get(navigator, "userAgentData");
  if (typeof data !== "object" || data === null) return undefined;
  const value: unknown = Reflect.get(data, "platform");
  return typeof value === "string" && value !== "" ? value : undefined;
};

const uaPlatform = clientHintPlatform();
const platform = detectPlatform({
  maxTouchPoints: navigator.maxTouchPoints,
  userAgent: navigator.userAgent,
  ...(uaPlatform ? { uaPlatform } : {}),
});

createRoot(root).render(
  <StrictMode>
    <App renderer={renderer} platform={platform} />
  </StrictMode>,
);
