import { useState } from "react";

const COLLAPSED_SECTIONS_KEY = "scuttle.sidebar.collapsedSections.v1";

const readCollapsedSections = (): ReadonlySet<string> => {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(COLLAPSED_SECTIONS_KEY) ?? "[]");
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((entry): entry is string => typeof entry === "string"));
  } catch {
    return new Set();
  }
};

const writeCollapsedSection = (id: string, collapsed: boolean) => {
  const next = new Set(readCollapsedSections());
  if (collapsed) next.add(id);
  else next.delete(id);
  try {
    localStorage.setItem(COLLAPSED_SECTIONS_KEY, JSON.stringify([...next]));
  } catch {
    // Ignore storage errors in restricted environments.
  }
};

export function useSectionCollapsed(id: string) {
  const [collapsed, setCollapsed] = useState(() => readCollapsedSections().has(id));

  const toggle = () => {
    setCollapsed(!collapsed);
    writeCollapsedSection(id, !collapsed);
  };

  return { collapsed, toggle };
}
