export type NormalizedPath =
  | { readonly ok: true; readonly path: string }
  | { readonly ok: false; readonly reason: string };

/** Resolves dot segments and duplicate slashes, then decodes the result. */
export const normalizePath = (raw: string): NormalizedPath => {
  if (typeof raw !== "string" || !raw.startsWith("/")) return { ok: false, reason: "not absolute" };
  const out: string[] = [];
  for (const segment of raw.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      out.pop();
      continue;
    }
    out.push(segment);
  }
  try {
    return { ok: true, path: decodeURIComponent(`/${out.join("/")}`) };
  } catch {
    return { ok: false, reason: "malformed percent-encoding" };
  }
};

/** The tenant a normalized path belongs to: `/tenants/<id>/...`, or null. */
export const tenantOf = (path: string): string | null => {
  const [, first, tenant] = path.split("/");
  return first === "tenants" && tenant ? tenant : null;
};
