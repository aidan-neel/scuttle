// A TLS-terminating proxy can change the scheme while preserving the host.
export const isTrustedOrigin = (origin: string | null, url: URL): boolean =>
  origin === null || URL.parse(origin)?.host === url.host;
