import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type {
  HarnessStandardsState,
  HarnessSyncState,
  ModelInstructionsProvider,
} from "@scuttle/contracts";
import {
  type HarnessSkill,
  type HarnessSkillsState,
  inspectHarnessSkills,
  linkHarnessSkills,
} from "./harnessSkills.ts";
import { HARNESS_SPECS, type HarnessSpec, isHarnessInstalled } from "./harnessSpecs.ts";
import {
  inspectHarnessStandards,
  unmanagedStandards,
  writeHarnessStandards,
} from "./harnessStandards.ts";

/** `off` leaves every harness's own instruction file alone. */
export type HarnessStandardsSource =
  | { readonly kind: "off" }
  | {
      readonly kind: "on";
      readonly contentFor: (provider: ModelInstructionsProvider | null) => string;
    };

export interface HarnessSyncSource {
  readonly homeDir: string;
  readonly personalDir: string;
  readonly skills: ReadonlyArray<HarnessSkill>;
  readonly standards: HarnessStandardsSource;
}

type StandardsStep = (path: string, content: string) => HarnessStandardsState;

const resolveStandards = (
  spec: HarnessSpec,
  source: HarnessSyncSource,
  apply: StandardsStep,
): HarnessStandardsState => {
  if (spec.standards === null) return { kind: "unsupported" };
  const path = NodePath.join(source.homeDir, spec.standards.file);
  if (source.standards.kind === "off" || !isHarnessInstalled(spec, source.homeDir)) {
    return unmanagedStandards(path);
  }

  return apply(path, source.standards.contentFor(spec.standards.provider));
};

const NOT_INSTALLED: HarnessSkillsState = { status: "not-installed", linkedCount: 0 };

const describeHarnesses = (
  source: HarnessSyncSource,
  standardsStep: StandardsStep,
): ReadonlyArray<HarnessSyncState> => {
  const scuttle: HarnessSyncState = {
    id: "scuttle",
    name: "Scuttle",
    path: source.personalDir,
    status: "synced",
    linkedCount: source.skills.length,
    standards: { kind: "unsupported" },
  };
  const harnesses = HARNESS_SPECS.map((spec): HarnessSyncState => {
    const path = NodePath.join(source.homeDir, spec.skillsDir);
    const skills = isHarnessInstalled(spec, source.homeDir)
      ? inspectHarnessSkills(path, source.skills)
      : NOT_INSTALLED;

    return {
      id: spec.id,
      name: spec.name,
      path,
      ...skills,
      standards: resolveStandards(spec, source, standardsStep),
    };
  });

  return [scuttle, ...harnesses];
};

export const inspectLocalHarnesses = (source: HarnessSyncSource): ReadonlyArray<HarnessSyncState> =>
  describeHarnesses(source, inspectHarnessStandards);

/** Links skills into every installed harness and, when standards are on, writes their blocks. */
export const syncLocalHarnesses = (
  source: HarnessSyncSource,
): { readonly harnesses: ReadonlyArray<HarnessSyncState>; readonly syncedCount: number } => {
  const installed = HARNESS_SPECS.filter((spec) => isHarnessInstalled(spec, source.homeDir));
  const skillsDirs = new Set(installed.map((spec) => spec.skillsDir));
  for (const skillsDir of skillsDirs) {
    linkHarnessSkills(NodePath.join(source.homeDir, skillsDir), source.skills);
  }

  return {
    harnesses: describeHarnesses(source, writeHarnessStandards),
    syncedCount: installed.length,
  };
};

const SCUTTLE_BLOCK = "<!-- BEGIN scuttle-stack";

/**
 * Takes Scuttle's own block out of every harness's instruction file and leaves the rest. Returns
 * the files that still hold one because changing them could touch someone else's text.
 */
export const removeHarnessStandards = (homeDir: string): ReadonlyArray<string> =>
  HARNESS_SPECS.flatMap(({ standards }) =>
    standards === null ? [] : [NodePath.join(homeDir, standards.file)],
  ).filter((path) => {
    writeHarnessStandards(path, "");
    return NodeFS.existsSync(path) && NodeFS.readFileSync(path, "utf8").includes(SCUTTLE_BLOCK);
  });
