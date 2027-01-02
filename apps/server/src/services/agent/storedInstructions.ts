import { createHash } from "node:crypto";
import type { Agent } from "@scuttle/contracts";
import { defaultInstructionsMd, orchestratorInstructionsMd } from "./agentPrompts.ts";

/**
 * Digests of every default section that earlier releases stored in agent profiles and that has
 * since changed. When a default section changes, add the digest of the text it replaces.
 */
const RETIRED_SECTIONS: ReadonlySet<string> = new Set([
  "02a48dd460534a9c",
  "0315424b2cbddedd",
  "056ae275b556e829",
  "0e2ae60ef6b306a0",
  "1030c4d957723aa1",
  "1133788869870313",
  "16f9c6a5d72170d4",
  "2571dd357adb0f26",
  "2ddb177906cabb7c",
  "436a78f8f069be7b",
  "46623c6aa711a327",
  "50060b447dce5032",
  "500e8bb5b4db8039",
  "52d467fed34d53bb",
  "55c0299f3bb24142",
  "5902ad955ba8bb5b",
  "5f8cfccf080b83ee",
  "610fb30bd9279e92",
  "61f59f2eb85ce2c0",
  "66435074c558e2b9",
  "666ab27eeb9597e8",
  "6a499c841c07151f",
  "7540489f90113511",
  "773f41f16e056bbb",
  "905299fd12d482a3",
  "97e75a2539e51213",
  "9bea25250ae33423",
  "9cbd21a677907ce4",
  "9e45d2408f17895d",
  "af6d720bdfaef890",
  "b2266333607b92b1",
  "b5b40d9f5079ace7",
  "c24949efaaac3f0b",
  "c5a3ef8f81b39f3b",
  "d006dd1776696687",
  "d5d3ea452946cc7d",
  "d7423589b843c590",
  "d88b6661c9e63c6e",
  "e62ded9be4faa625",
  "fd71d48958e64901",
]);

/** A windows-1252 reading of a UTF-8 dash can end in a plain quote, as in `2â€"3`. */
const NON_ASCII = /(?:â€"|[^\t\n -~])+/g;

const PREAMBLE_TITLE = /^# (.+?)(?: Captain Skill)?\n/;

/** Leaves out what differs between two copies of one default: names, paths, line ends, encoding. */
const normalizeSection = (section: string): string => {
  const text = section.trimEnd().replaceAll("\r\n", "\n").replaceAll(NON_ASCII, "?");
  const agentName = PREAMBLE_TITLE.exec(text)?.[1];
  if (agentName === undefined) return text;

  return text
    .replaceAll(`**${agentName}**`, "**<agent>**")
    .replace(`# ${agentName}`, "# <agent>")
    .replace(/\*\*[^*\n]+\*\* \(`[^`\n]*`\)/, "**<project>** (`<path>`)");
};

const sectionDigest = (section: string): string =>
  createHash("sha256").update(normalizeSection(section)).digest("hex").slice(0, 16);

const splitSections = (instructionsMd: string): ReadonlyArray<string> =>
  instructionsMd.split(/^(?=## )/m);

const headingOf = (section: string): string => section.split(/\r?\n/, 1)[0] ?? "";

type ProfileOwner = Pick<Agent, "kind" | "name" | "projectName" | "projectPath">;

/** The current default text that takes a retired section's place, or none if it is gone. */
const replacementFor = (section: string, owner: ProfileOwner): string => {
  const [preamble = "", ...sections] = splitSections(
    owner.kind === "orchestrator"
      ? orchestratorInstructionsMd(owner.name)
      : defaultInstructionsMd(owner.name, owner.projectName, owner.projectPath),
  );
  const heading = headingOf(section);
  if (!heading.startsWith("## ")) return preamble;
  // The first releases kept everything a lead does in this one section.
  if (heading === "## Responsibilities") return sections.join("");

  return sections.find((candidate) => headingOf(candidate) === heading) ?? "";
};

/**
 * Brings the default text in a stored profile up to date. Only sections that still match an old
 * default change, so whatever the user wrote or edited stays exactly as it is.
 */
export const upgradeStoredInstructions = (stored: string, owner: ProfileOwner): string => {
  const sections = splitSections(stored);
  const retired = sections.map((section) => RETIRED_SECTIONS.has(sectionDigest(section)));
  if (!retired.includes(true)) return stored;

  return sections
    .map((section, index) =>
      retired[index] === true ? `${replacementFor(section, owner).trimEnd()}\n\n` : section,
    )
    .filter((section) => section.trim().length > 0)
    .join("")
    .trimEnd();
};
