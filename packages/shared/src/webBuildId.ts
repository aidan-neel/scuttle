import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";

export const WEB_BUILD_ID_META_NAME = "scuttle-web-build-id";

export const DEV_WEB_BUILD_ID = "dev";

const BUILD_ID_META_RE = /<meta name="scuttle-web-build-id" content="([0-9a-f]+)"/u;

export const hashWebBuildId = (input: string): string =>
  bytesToHex(sha256(utf8ToBytes(input))).slice(0, 12);

export const webBuildIdFromIndexHtml = (html: string): string =>
  BUILD_ID_META_RE.exec(html)?.[1] ?? hashWebBuildId(html);

export const isWebReloadNeeded = (
  clientBuildId: string | undefined,
  serverBuildId: string,
): clientBuildId is string =>
  clientBuildId !== undefined &&
  clientBuildId.length > 0 &&
  clientBuildId !== DEV_WEB_BUILD_ID &&
  serverBuildId !== DEV_WEB_BUILD_ID &&
  clientBuildId !== serverBuildId;
