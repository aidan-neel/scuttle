import { DesktopUpdateTrack, MODEL_TIER_SIZES, ProviderKind } from "@scuttle/contracts";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [
    react({ compiler: true }),
    tailwindcss(),
    {
      name: "landing-variants",
      enforce: "post",
      generateBundle(_, bundle) {
        const index = bundle["index.html"];
        if (index?.type !== "asset") this.error("Missing landing page HTML");
        for (const variant of [1, 2, 3, 4]) {
          this.emitFile({ type: "asset", fileName: `${variant}/index.html`, source: index.source });
        }
      },
    },
  ],
  resolve: { tsconfigPaths: true, dedupe: ["react", "react-dom"] },
  define: {
    "import.meta.env.PROVIDER_COUNT": ProviderKind.literals.length,
    "import.meta.env.MODEL_TIERS": MODEL_TIER_SIZES.length,
    "import.meta.env.UPDATE_TRACKS": DesktopUpdateTrack.literals.length,
  },
  server: { host: "127.0.0.1", port: 5179, strictPort: true },
  preview: { host: "127.0.0.1", port: 5179, strictPort: true },
});
