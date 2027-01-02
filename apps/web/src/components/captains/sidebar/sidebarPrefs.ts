import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useState } from "react";

const STORAGE_KEY = "scuttle.captainsSidebar";

export const SidebarPrefs = Schema.Struct({
  groupBy: Schema.Literals(["projects", "none"]),
  density: Schema.Literals(["detailed", "compact"]),
});
export type SidebarPrefs = typeof SidebarPrefs.Type;

export const DEFAULT_PREFS: SidebarPrefs = { groupBy: "none", density: "detailed" };

/** Earlier versions could also group by thread folders. */
const StoredPrefs = Schema.Struct({
  ...SidebarPrefs.fields,
  groupBy: Schema.Literals(["projects", "folders", "none"]),
});
const decode = Schema.decodeUnknownOption(Schema.fromJsonString(StoredPrefs));

export const readPrefs = (): SidebarPrefs => {
  try {
    const stored = Option.getOrElse(decode(localStorage.getItem(STORAGE_KEY)), () => DEFAULT_PREFS);
    return { ...stored, groupBy: stored.groupBy === "projects" ? "projects" : "none" };
  } catch {
    return DEFAULT_PREFS;
  }
};

export function useSidebarPrefs() {
  const [prefs, setPrefs] = useState(readPrefs);

  const update = (next: SidebarPrefs) => {
    setPrefs(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      return;
    }
  };

  return [prefs, update] as const;
}
