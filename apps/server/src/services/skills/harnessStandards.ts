import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { HarnessStandardsState } from "@scuttle/contracts";
import { containsBlockMarkers, parseManagedFile, withManagedBlock } from "./managedBlock.ts";

type TargetFile =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "unusable"; readonly detail: string };

const describeError = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

const readTarget = (path: string): TargetFile => {
  const stat = NodeFS.lstatSync(path, { throwIfNoEntry: false });
  if (stat === undefined) return { kind: "text", text: "" };
  if (stat.isSymbolicLink()) {
    return { kind: "unusable", detail: `The file is a link to ${NodeFS.readlinkSync(path)}.` };
  }
  if (!stat.isFile()) return { kind: "unusable", detail: "This path is not a file." };

  try {
    const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
    return { kind: "text", text: decoder.decode(NodeFS.readFileSync(path)) };
  } catch (cause) {
    return { kind: "unusable", detail: `The file could not be read: ${describeError(cause)}` };
  }
};

interface StandardsPlan {
  readonly state: HarnessStandardsState;
  /** The file's full next text, or null when nothing needs writing. */
  readonly nextText: string | null;
}

const planStandards = (path: string, content: string): StandardsPlan => {
  const target = readTarget(path);
  if (target.kind === "unusable") {
    const state = { kind: "conflict", path, hasAstackBlock: false, detail: target.detail } as const;
    return { state, nextText: null };
  }
  const file = parseManagedFile(target.text);
  const { hasAstackBlock } = file;
  if (file.kind === "conflict") {
    return {
      state: { kind: "conflict", path, hasAstackBlock, detail: file.detail },
      nextText: null,
    };
  }
  if (containsBlockMarkers(content)) {
    const detail = "Your instructions contain Scuttle or astack block markers. Remove them first.";
    return { state: { kind: "conflict", path, hasAstackBlock, detail }, nextText: null };
  }

  const nextText = withManagedBlock(target.text, file.block, content);
  return nextText === target.text
    ? { state: { kind: "synced", path, hasAstackBlock }, nextText: null }
    : { state: { kind: "behind", path, hasAstackBlock }, nextText };
};

/** Replaces the file in one step, so a crash never leaves the user's own text half-written. */
const replaceFile = (path: string, text: string): void => {
  if (text.length === 0) {
    NodeFS.rmSync(path, { force: true });
    return;
  }
  const mode = NodeFS.statSync(path, { throwIfNoEntry: false })?.mode;
  const staged = NodePath.join(NodePath.dirname(path), `.scuttle-stack-${crypto.randomUUID()}`);
  NodeFS.mkdirSync(NodePath.dirname(path), { recursive: true });
  try {
    NodeFS.writeFileSync(staged, text, mode === undefined ? {} : { mode });
    NodeFS.renameSync(staged, path);
  } finally {
    NodeFS.rmSync(staged, { force: true });
  }
};

export const inspectHarnessStandards = (path: string, content: string): HarnessStandardsState =>
  planStandards(path, content).state;

/** A harness whose standards Scuttle does not manage right now. */
export const unmanagedStandards = (path: string): HarnessStandardsState => {
  const target = readTarget(path);
  const hasAstackBlock = target.kind === "text" && parseManagedFile(target.text).hasAstackBlock;
  return { kind: "off", path, hasAstackBlock };
};

/** Writes Scuttle's block, or removes it when `content` is empty. All other text stays as it is. */
export const writeHarnessStandards = (path: string, content: string): HarnessStandardsState => {
  const { state, nextText } = planStandards(path, content);
  if (nextText === null) return state;

  try {
    replaceFile(path, nextText);
  } catch (cause) {
    const detail = `The file could not be written: ${describeError(cause)}`;
    return { kind: "conflict", path, hasAstackBlock: false, detail };
  }
  return inspectHarnessStandards(path, content);
};
