import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

const DEV_ICONS_DIR = fileURLToPath(new URL("../dev-icons", import.meta.url));

export const DEV_ICON_TYPES: ReadonlyMap<string, string> = new Map([
  ["/favicon.ico", "image/x-icon"],
  ["/favicon.svg", "image/svg+xml"],
  ["/apple-touch-icon.png", "image/png"],
]);

/** Serves the orange dev server icons in place of the public ones, so `vite build` never ships them. */
export const devIconsPlugin = (dir = DEV_ICONS_DIR): Plugin => ({
  name: "scuttle-dev-icons",
  apply: "serve",
  configureServer: (server) => {
    server.middlewares.use((req, res, next) => {
      const path = new URL(req.url ?? "/", "http://dev.invalid").pathname;
      const type = DEV_ICON_TYPES.get(path);
      if (type === undefined) return next();

      res.setHeader("Content-Type", type);
      res.setHeader("Cache-Control", "no-cache");
      res.end(NodeFS.readFileSync(NodePath.join(dir, path)));
    });
  },
});
