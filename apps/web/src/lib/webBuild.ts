import { DEV_WEB_BUILD_ID, WEB_BUILD_ID_META_NAME } from "@scuttle/shared/webBuildId";

declare const __SCUTTLE_WEB_VERSION__: string | undefined;

export const WEB_APP_VERSION: string =
  typeof __SCUTTLE_WEB_VERSION__ === "string" ? __SCUTTLE_WEB_VERSION__ : "0.1.0";

export const readWebBuildId = (root: ParentNode): string =>
  root.querySelector<HTMLMetaElement>(`meta[name="${WEB_BUILD_ID_META_NAME}"]`)?.content ||
  DEV_WEB_BUILD_ID;

export const WEB_APP_BUILD_ID: string =
  typeof document === "undefined" ? DEV_WEB_BUILD_ID : readWebBuildId(document);
