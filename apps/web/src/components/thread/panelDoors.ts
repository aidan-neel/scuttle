import type { ForgeKind, GitStatus, PrWatch } from "@scuttle/contracts";
import { type WatchTone, watchTone } from "@/components/git/prWatchTone.ts";
import { REQUEST_NOUN } from "@/components/git/requestNoun.ts";
import {
  gitAvailability,
  isSurfaceDisabled,
  type LaunchableSurface,
  SURFACE_KEYS,
  type SidebarSurface,
} from "@/components/preview/sidebarModel.ts";
import { prNumberLabel } from "./entityLinks.ts";

export type DoorId = LaunchableSurface | "design";

export type PaneView =
  | { readonly kind: "closed" }
  | { readonly kind: "preview"; readonly surface: SidebarSurface }
  | { readonly kind: "design" };

export type CheckState =
  | { readonly kind: "failing"; readonly count: number }
  | { readonly kind: "running"; readonly count: number }
  | { readonly kind: "passing" }
  | { readonly kind: "merged" }
  | { readonly kind: "closed" };

export interface Door {
  readonly id: DoorId;
  readonly label: string;
  readonly name: string;
  readonly pressed: boolean;
  readonly disabled: boolean;
  readonly tooltip: string;
  readonly shortcut: string | null;
  readonly count: number | null;
  readonly checks: CheckState | null;
}

interface RequestSummary {
  readonly label: string;
  readonly name: string;
  readonly checks: CheckState | null;
}

export const checkStateText = (state: CheckState): string => {
  switch (state.kind) {
    case "failing":
    case "running":
      return `${state.count} ${state.kind}`;
    case "passing":
      return "Passing";
    case "merged":
      return "Merged";
    case "closed":
      return "Closed";
  }
};

const isOpen = (watch: PrWatch) => {
  const tone = watchTone(watch);
  return tone !== "merged" && tone !== "closed";
};

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const singleCheckState = (watch: PrWatch): CheckState | null => {
  const tone = watchTone(watch);
  switch (tone) {
    case "failed":
      return { kind: "failing", count: watch.lastSnapshot?.failedChecks ?? 0 };
    case "pending":
      return { kind: "running", count: watch.lastSnapshot?.pendingChecks ?? 0 };
    case "passed":
      return { kind: "passing" };
    case "merged":
    case "closed":
      return { kind: tone };
    case "none":
    case "unknown":
      return null;
  }
};

const combinedCheckState = (watches: ReadonlyArray<PrWatch>): CheckState | null => {
  const tones = watches.map(watchTone);
  const countOf = (wanted: WatchTone) => tones.filter((tone) => tone === wanted).length;
  if (countOf("failed") > 0) return { kind: "failing", count: countOf("failed") };
  if (countOf("pending") > 0) return { kind: "running", count: countOf("pending") };
  return countOf("passed") === tones.length ? { kind: "passing" } : null;
};

const latestOf = (watches: ReadonlyArray<PrWatch>): PrWatch | undefined =>
  watches.toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];

export const summarizeRequests = (
  watches: ReadonlyArray<PrWatch>,
  fallbackForge: ForgeKind,
): RequestSummary => {
  const open = watches.filter(isOpen);
  if (open.length > 1) {
    const noun = REQUEST_NOUN[open[0]?.forge ?? fallbackForge];
    const checks = combinedCheckState(open);
    return {
      label: `${open.length} ${noun.short}s`,
      name: `${open.length} ${noun.long}s${checks === null ? "" : `, ${checkStateText(checks).toLowerCase()}`}`,
      checks,
    };
  }
  const only = open[0] ?? latestOf(watches);
  if (only === undefined) {
    const label = capitalize(REQUEST_NOUN[fallbackForge].long);
    return { label, name: label, checks: null };
  }
  const label = prNumberLabel(only);
  const checks = singleCheckState(only);
  return {
    label,
    name: `${capitalize(REQUEST_NOUN[only.forge].long)} ${label}${checks === null ? "" : `, ${checkStateText(checks).toLowerCase()}`}`,
    checks,
  };
};

const openDoor = (pane: PaneView): DoorId | null => {
  if (pane.kind === "closed") return null;
  if (pane.kind === "design") return "design";
  if (pane.surface === "launcher") return null;
  return pane.surface === "new-tab" ? "browser" : pane.surface;
};

export const buildDoors = (input: {
  readonly git: GitStatus | null;
  readonly watches: ReadonlyArray<PrWatch>;
  readonly hasDesign: boolean;
  readonly pane: PaneView;
  readonly scratch: boolean;
}): ReadonlyArray<Door> => {
  const { git, watches, hasDesign, pane, scratch } = input;
  const pressedId = openDoor(pane);
  const availability = gitAvailability(git);
  const forge: ForgeKind = git?.kind === "repo" && git.forge === "gitlab" ? "gitlab" : "github";
  const changed = git?.kind === "repo" ? git.summary.changed : 0;
  const requests = summarizeRequests(watches, forge);

  const surfaceDoor = (
    id: LaunchableSurface,
    parts: Pick<Door, "label" | "name" | "count" | "checks">,
  ): Door => {
    const disabled = isSurfaceDisabled(id, availability);
    return {
      id,
      ...parts,
      pressed: pressedId === id,
      disabled,
      tooltip: disabled ? `${parts.name}: not a Git repository` : parts.name,
      shortcut: disabled ? null : SURFACE_KEYS[id],
    };
  };

  const gitDoors = scratch
    ? []
    : [
        surfaceDoor("changes", {
          label: "Changes",
          name:
            changed === 0 ? "Changes" : `Changes, ${changed} ${changed === 1 ? "file" : "files"}`,
          count: changed === 0 ? null : changed,
          checks: null,
        }),
        surfaceDoor("requests", { ...requests, count: null }),
      ];
  const doors: ReadonlyArray<Door> = [
    ...gitDoors,
    surfaceDoor("browser", { label: "Browser", name: "Browser", count: null, checks: null }),
  ];
  if (!hasDesign) return doors;
  return [
    ...doors,
    {
      id: "design",
      label: "Design",
      name: "Design",
      pressed: pressedId === "design",
      disabled: false,
      tooltip: "Design",
      shortcut: null,
      count: null,
      checks: null,
    },
  ];
};

export const paneToReopen = (
  last: "preview" | "design",
  hasDesign: boolean,
): "preview" | "design" => (last === "design" && hasDesign ? "design" : "preview");
