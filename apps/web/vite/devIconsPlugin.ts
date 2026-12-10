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

const DEV_SERVER_BOOT_SPLASH = `<div class="scuttle-dev-splash" aria-hidden="true"><style>.scuttle-dev-splash{position:fixed;inset:0;display:grid;place-items:center;overflow:hidden;background:linear-gradient(rgb(255 246 238/.14) 1px,transparent 1px),linear-gradient(90deg,rgb(255 246 238/.14) 1px,transparent 1px),linear-gradient(rgb(255 250 244/.26) 2px,transparent 2px),linear-gradient(90deg,rgb(255 250 244/.26) 2px,transparent 2px),linear-gradient(-187deg,#ffa05c,#ff993d 42%,#ec8b28 78%,#d6811f);background-size:32px 32px,32px 32px,128px 128px,128px 128px,100% 100%;color:#fff5ea;font:13px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,sans-serif}.scuttle-dev-splash-reticle{position:absolute;top:50%;left:50%;width:184px;height:184px;overflow:visible;transform:translate(-50%,-50%)}.scuttle-dev-splash-mark{position:relative;width:56px;height:56px;filter:drop-shadow(0 10px 18px rgb(138 82 12/.34))}.scuttle-dev-splash-body{position:absolute;inset:0;overflow:hidden;background:#fcf9f7;clip-path:path("M6.57 10.57Q9.79 -2.31 22.68 0.9L45.43 6.57Q58.31 9.79 55.1 22.68L49.43 45.43Q46.21 58.31 33.32 55.1L10.57 49.43Q-2.31 46.21 0.9 33.32Z")}.scuttle-dev-splash-mark svg{position:relative;display:block;width:100%;height:100%}</style><svg class="scuttle-dev-splash-reticle" viewBox="0 0 200 200" fill="none" stroke="#fff5ea" stroke-width="1.6" stroke-linecap="round"><circle cx="100" cy="100" r="69" stroke-dasharray="7 6" opacity=".55"/><path d="M45 33v6M155 33v6M45 36h110M45 161v6M155 161v6M45 164h110M33 45h6M33 155h6M36 45v110M161 45h6M161 155h6M164 45v110" opacity=".7"/><path d="M23 27h8M27 23v8M169 24l7 7M176 24l-7 7M24 169l7 7M31 169l-7 7M169 173h8M173 169v8" opacity=".75"/></svg><div class="scuttle-dev-splash-mark"><div class="scuttle-dev-splash-body"></div><svg viewBox="17 17 86 86"><g fill="#a86b16" transform="translate(55 47)"><rect x="-4.905" y="-3.705" width="10.821" height="22.845" rx="4.5" transform="translate(-0.15 1.74) rotate(10)"/><rect x="19.035" y="-4.401" width="10.821" height="22.845" rx="4.5" transform="translate(0.15 -1.74) rotate(10)"/></g></svg></div></div>`;

/** Serves the orange dev server icons and boot splash instead of the public ones, so `vite build` never ships them. */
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
  transformIndexHtml: (html) =>
    html.replace('<div id="root"></div>', () => `<div id="root">${DEV_SERVER_BOOT_SPLASH}</div>`),
});
