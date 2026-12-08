export const sanitizeSlug = (raw: string): string => {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const boundary = cleaned.slice(0, 33).lastIndexOf("-");
  const slug = cleaned.length <= 32 ? cleaned : cleaned.slice(0, boundary > 0 ? boundary : 32);
  return slug.length > 0 ? slug : "thread";
};
