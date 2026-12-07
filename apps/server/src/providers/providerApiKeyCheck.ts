import type { ApiKeyRuntime } from "./providerAuthCatalog.ts";

const VERIFY_TIMEOUT_MS = 5_000;

export const apiKeyFormatError = (runtime: ApiKeyRuntime, apiKey: string): string | null => {
  if (runtime.rejectPrefix !== undefined && apiKey.startsWith(runtime.rejectPrefix.prefix))
    return runtime.rejectPrefix.message;
  return runtime.format.test(apiKey)
    ? null
    : `That doesn't look like ${runtime.formatHint}. Check it and try again.`;
};

export const verifyApiKey = async (
  fetchFn: typeof fetch,
  runtime: ApiKeyRuntime,
  apiKey: string,
): Promise<string | null> => {
  const { url, headers } = runtime.verify(apiKey);
  let status: number;
  try {
    const response = await fetchFn(url, {
      headers,
      signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS),
    });
    status = response.status;
    void response.body?.cancel().catch(() => undefined);
  } catch {
    return `Couldn't reach ${runtime.host} to verify the key. Check your connection and try again.`;
  }

  if (status >= 200 && status < 300) return null;
  if (runtime.rejectStatuses.includes(status))
    return `${runtime.vendor} rejected this key. Check it and try again.`;
  return `${runtime.vendor} couldn't verify the key right now (HTTP ${status}). Try again in a moment.`;
};
