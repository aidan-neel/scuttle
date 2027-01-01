import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useState } from "react";

const STORAGE_KEY = "scuttle.captainsSidebar";

export const SidebarPrefs = Schema.Struct({
  groupBy: Schema.Literals(["projects", "folders", "none"]),
  density: Schema.Literals(["detailed", "compact"]),
});
export type SidebarPrefs = typeof SidebarPrefs.Type;

export const DEFAULT_PREFS: SidebarPrefs = { groupBy: "folders", density: "detailed" };

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(SidebarPrefs));

const readPrefs = (): SidebarPrefs => {
  try {
    return Option.getOrElse(decode(localStorage.getItem(STORAGE_KEY)), () => DEFAULT_PREFS);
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
