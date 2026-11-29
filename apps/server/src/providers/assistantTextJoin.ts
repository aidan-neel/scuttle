export const paragraphSeparator = (existing: string, next: string): string => {
  if (existing.length === 0 || next.length === 0 || existing.endsWith("\n\n")) return "";
  if (existing.endsWith("\n")) return next.startsWith("\n") ? "" : "\n";
  return /^\s/.test(next) ? "" : "\n\n";
};
