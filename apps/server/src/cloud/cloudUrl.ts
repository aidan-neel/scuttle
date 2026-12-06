const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

export const INVALID_CLOUD_URL_MESSAGE =
  "Enter a full Scuttle Cloud URL, like https://api.usescuttle.com. Use https unless it points at this machine.";

/** Returns the origin plus path without a trailing slash, or null when it can't be a cloud URL. */
export const normalizeCloudUrl = (input: string): string | null => {
  let parsed: URL;
  try {
    parsed = new URL(input.trim());
  } catch {
    return null;
  }

  const isLocal = LOCAL_HOSTS.has(parsed.hostname);
  const protocolAllowed = parsed.protocol === "https:" || (isLocal && parsed.protocol === "http:");
  if (!protocolAllowed || parsed.username !== "" || parsed.password !== "") return null;

  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`;
};
