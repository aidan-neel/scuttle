import { DesktopUpdateTrack, MODEL_TIER_SIZES, ProviderKind } from "@scuttle/contracts";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react({ compiler: true }), tailwindcss()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  define: {
    "import.meta.env.PROVIDER_COUNT": ProviderKind.literals.length,
    "import.meta.env.MODEL_TIERS": MODEL_TIER_SIZES.length,
    "import.meta.env.UPDATE_TRACKS": DesktopUpdateTrack.literals.length,
  },
  server: { host: "127.0.0.1", port: 5179, strictPort: true },
  preview: { host: "127.0.0.1", port: 5179, strictPort: true },
});
