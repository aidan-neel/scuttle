import { isAllowedLocalOrigin } from "./httpResponse.ts";

// A TLS-terminating proxy can change the scheme while preserving the host.
export const isTrustedOrigin = (origin: string | null, url: URL): boolean =>
  origin === null || isAllowedLocalOrigin(origin) || URL.parse(origin)?.host === url.host;
