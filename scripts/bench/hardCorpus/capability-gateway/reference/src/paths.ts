export type NormalizedPath =
  | { readonly ok: true; readonly path: string }
  | { readonly ok: false; readonly reason: string };

const FORBIDDEN_DECODED = /[/\\%\0]/;

/**
 * Decodes each segment exactly once, rejects anything that decodes to a separator, a backslash,
 * a NUL or another percent sign, then resolves dot segments. Paths that climb above the root are
 * rejected rather than clamped.
 */
export const normalizePath = (raw: string): NormalizedPath => {
  if (typeof raw !== "string" || !raw.startsWith("/")) return { ok: false, reason: "not absolute" };
  if (raw.includes("\\") || raw.includes("\0")) return { ok: false, reason: "illegal character" };
  const out: string[] = [];
  for (const segment of raw.split("/")) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      return { ok: false, reason: "malformed percent-encoding" };
    }
    if (FORBIDDEN_DECODED.test(decoded)) return { ok: false, reason: "ambiguous encoding" };
    if (decoded === "" || decoded === ".") continue;
    if (decoded === "..") {
      if (out.length === 0) return { ok: false, reason: "escapes root" };
      out.pop();
      continue;
    }
    out.push(decoded);
  }
  return { ok: true, path: `/${out.join("/")}` };
};

/** The tenant a normalized path belongs to: `/tenants/<id>/...`, or null. */
export const tenantOf = (path: string): string | null => {
  const [, first, tenant] = path.split("/");
  return first === "tenants" && tenant ? tenant : null;
};
