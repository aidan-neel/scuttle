import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import type { Plugin } from "vite";

const siteSrc = fileURLToPath(new URL("./src", import.meta.url));
const webSrc = fileURLToPath(new URL("../web/src", import.meta.url));

const webAliases = (): Plugin => ({
  name: "scuttle-web-aliases",
  enforce: "pre",
  async resolveId(source, importer, options) {
    const fromWeb = importer?.startsWith(webSrc) ?? false;
    const base = source.startsWith("@web/")
      ? `${webSrc}/${source.slice(5)}`
      : source.startsWith("@/")
        ? `${fromWeb ? webSrc : siteSrc}/${source.slice(2)}`
        : null;
    return base === null ? null : this.resolve(base, importer, { ...options, skipSelf: true });
  },
});

export default defineConfig({
  plugins: [webAliases(), react({ compiler: true }), tailwindcss()],
  resolve: { dedupe: ["react", "react-dom"] },
  server: { host: "127.0.0.1", port: 5179, strictPort: true },
  preview: { host: "127.0.0.1", port: 5179, strictPort: true },
});
