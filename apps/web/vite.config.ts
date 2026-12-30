import * as NodeFS from "node:fs";
import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { asciiScriptsPlugin } from "./vite/asciiScriptsPlugin.ts";
import { devIconsPlugin } from "./vite/devIconsPlugin.ts";
import { sharedWorkerPlugin } from "./vite/sharedWorkerPlugin.ts";
import { stripLegacyWoffPlugin } from "./vite/stripLegacyWoffPlugin.ts";
import { webBuildIdPlugin } from "./vite/webBuildIdPlugin.ts";

const serverTarget = process.env.SCUTTLE_SERVER_PROXY_TARGET ?? "http://127.0.0.1:4310";
const webPkg = JSON.parse(
  NodeFS.readFileSync(fileURLToPath(new URL("./package.json", import.meta.url)), "utf8"),
) as { readonly version?: string };
const webVersion = typeof webPkg.version === "string" ? webPkg.version : "0.1.0";

export default defineConfig({
  define: {
    __SCUTTLE_WEB_VERSION__: JSON.stringify(webVersion),
  },
  plugins: [
    tanstackRouter({
      target: "react",
      autoCodeSplitting: true,
      codeSplittingOptions: {
        defaultBehavior: [["component"], ["errorComponent"], ["notFoundComponent"]],
        splitBehavior: ({ routeId }) => (routeId === "/" ? [] : undefined),
      },
    }),
    react({ compiler: true }),
    tailwindcss(),
    sharedWorkerPlugin(),
    webBuildIdPlugin(),
    stripLegacyWoffPlugin(),
    devIconsPlugin(),
    asciiScriptsPlugin(),
  ],
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
    dedupe: [
      "react",
      "react-dom",
      "react/jsx-runtime",
      "react/jsx-dev-runtime",
      "react/compiler-runtime",
    ],
  },
  optimizeDeps: {
    entries: ["index.html", "src/routes/**/*.{ts,tsx}", "src/components/**/*.{ts,tsx}"],
    include: [
      "react",
      "react-dom",
      "react-dom/client",
      "react/jsx-runtime",
      "react/jsx-dev-runtime",
      "react/compiler-runtime",
      "@tanstack/react-router",
      "motion/react",
      "skullet/react",
      "@base-ui/react/button",
      "@base-ui/react/combobox",
      "@base-ui/react/context-menu",
      "@base-ui/react/dialog",
      "@base-ui/react/menu",
      "@base-ui/react/popover",
      "@base-ui/react/switch",
      "@base-ui/react/tabs",
      "@mynaui/icons-react",
      "lexical",
      "@lexical/react/LexicalComposer",
      "@lexical/react/LexicalComposerContext",
      "@lexical/react/LexicalContentEditable",
      "@lexical/react/LexicalEditorRefPlugin",
      "@lexical/react/LexicalErrorBoundary",
      "@lexical/react/LexicalHistoryPlugin",
      "@lexical/react/LexicalPlainTextPlugin",
      "@lexical/react/useLexicalNodeSelection",
      "marked",
      "cn",
      "effect/Effect",
      "effect/Option",
      "effect/Schema",
    ],
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    proxy: {
      "/api": {
        target: serverTarget,
        ws: true,
        changeOrigin: true,
      },
      "/ws": {
        target: serverTarget,
        ws: true,
        changeOrigin: true,
      },
    },
  },
  worker: {
    format: "es",
  },
  build: {
    chunkSizeWarningLimit: 1000,
    modulePreload: {
      resolveDependencies: (_filename, deps, { hostId }) =>
        hostId.includes("codeHighlight") || hostId.includes("code-highlight") ? [] : deps,
    },
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: "vite-preload",
              test: /preload-helper/,
              priority: 50,
            },
            {
              name: "code-highlight-worker",
              test: /codeHighlight\.worker\.ts$/,
              priority: 40,
            },
            {
              name: "code-highlight-engine",
              test: /(?:codeHighlightEngine\.ts|node_modules[\\/](?:@shikijs[\\/](?:core|engine-javascript|types|vscode-textmate)|shiki[\\/](?:core|engine)|oniguruma-to-es))/,
              priority: 35,
            },
            {
              name: "vendor-react",
              test: /node_modules[\\/](react|react-dom|scheduler|@tanstack)[\\/]/,
              priority: 30,
            },
            {
              name: "vendor-effect",
              test: /node_modules[\\/]effect[\\/]/,
              priority: 25,
            },
            {
              name: "vendor-motion",
              test: /node_modules[\\/](motion|motion-dom|motion-utils|framer-motion)[\\/]/,
              priority: 20,
            },
            {
              name: "boot",
              tags: ["$initial"],
              minSize: 20_000,
              priority: 10,
            },
          ],
        },
      },
    },
  },
});
