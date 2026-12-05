import { hashWebBuildId, WEB_BUILD_ID_META_NAME } from "@scuttle/shared/webBuildId";
import type { Plugin } from "vite";

export const webBuildIdPlugin = (): Plugin => ({
  name: "scuttle-web-build-id",
  apply: "build",
  transformIndexHtml: {
    order: "post",
    handler: (html) => [
      {
        tag: "meta",
        attrs: { name: WEB_BUILD_ID_META_NAME, content: hashWebBuildId(html) },
        injectTo: "head",
      },
    ],
  },
});
