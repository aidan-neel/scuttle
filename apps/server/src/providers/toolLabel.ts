import * as NodePath from "node:path";
import type { ActivityKind } from "@scuttle/contracts";

export interface ToolActivityPresentation {
  readonly activityKind: ActivityKind;
  readonly activeLabel: string;
  readonly label: string;
  readonly detail?: string | undefined;
}

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : undefined;

const asString = (value: unknown): string | undefined => {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
};

const shortPath = (raw: string): string => {
  const normalized = raw.replaceAll("\\", "/");
  const parts = normalized.split("/").filter((part) => part.length > 0);
  if (parts.length <= 2) return normalized;
  return parts.slice(-2).join("/");
};

const truncate = (value: string, max = 72): string =>
  value.length <= max ? value : `${value.slice(0, max - 1)}…`;

const extractCommand = (input: Record<string, unknown> | undefined): string | undefined => {
  if (!input) return undefined;
  const direct = asString(input.command) ?? asString(input.cmd) ?? asString(input.CommandLine);
  if (direct) return direct;
  if (Array.isArray(input.command)) {
    const joined = input.command
      .filter((part): part is string => typeof part === "string")
      .join(" ");
    if (joined.trim().length > 0) return joined.trim();
  }
  return undefined;
};

const extractFilePath = (input: Record<string, unknown> | undefined): string | undefined => {
  if (!input) return undefined;
  return (
    asString(input.file_path) ??
    asString(input.filePath) ??
    asString(input.path) ??
    asString(input.Path) ??
    asString(input.filename)
  );
};

const extractQuery = (input: Record<string, unknown> | undefined): string | undefined => {
  if (!input) return undefined;
  return (
    asString(input.pattern) ??
    asString(input.query) ??
    asString(input.glob) ??
    asString(input.search)
  );
};

const COMMAND_TOOLS = new Set([
  "bash",
  "shell",
  "run_command",
  "command_execution",
  "execute",
  "terminal",
]);
const READ_TOOLS = new Set(["read", "read_file", "view_file", "cat"]);
const EDIT_TOOLS = new Set([
  "edit",
  "write",
  "edit_file",
  "write_file",
  "multiedit",
  "notebookedit",
  "file_change",
  "apply_patch",
]);
const SEARCH_TOOLS = new Set([
  "grep",
  "glob",
  "search",
  "websearch",
  "web_search",
  "search_web",
  "find_by_name",
  "grep_search",
]);
const FETCH_TOOLS = new Set(["webfetch", "fetch"]);

export const presentToolActivity = (
  rawName: string,
  rawInput: unknown,
  fallbackTitle?: string,
): ToolActivityPresentation => {
  const input = asRecord(rawInput);
  const name = rawName.trim().toLowerCase();
  const description = asString(input?.description) ?? asString(input?.toolSummary);

  if (COMMAND_TOOLS.has(name)) {
    const command = extractCommand(input);
    const active = description ? truncate(description) : "Running a script";
    const done = description
      ? truncate(description.replace(/^Running\b/i, "Ran").replace(/^Checking\b/i, "Checked"))
      : "Ran a script";
    return {
      activityKind: "command",
      activeLabel: active,
      label: done,
      detail: command,
    };
  }

  if (READ_TOOLS.has(name)) {
    const filePath = extractFilePath(input);
    const target = filePath ? shortPath(filePath) : "a file";
    return {
      activityKind: "file",
      activeLabel: `Reading ${target}`,
      label: `Read ${target}`,
      detail: filePath,
    };
  }

  if (EDIT_TOOLS.has(name)) {
    const filePath = extractFilePath(input);
    const target = filePath ? shortPath(filePath) : "files";
    const verb = name.includes("write") ? ["Writing", "Wrote"] : ["Editing", "Edited"];
    return {
      activityKind: "file",
      activeLabel: `${verb[0]} ${target}`,
      label: `${verb[1]} ${target}`,
      detail: filePath,
    };
  }

  if (SEARCH_TOOLS.has(name)) {
    const query = extractQuery(input);
    const isWeb = name.includes("web");
    const target = query ? `"${truncate(query, 44)}"` : isWeb ? "the web" : "the codebase";
    return {
      activityKind: "search",
      activeLabel: `Searching ${target}`,
      label: `Searched ${target}`,
      detail: query,
    };
  }

  if (FETCH_TOOLS.has(name)) {
    const url = asString(input?.url);
    const host = url ? NodePath.basename(url.replace(/\/+$/, "")) : "page";
    return {
      activityKind: "search",
      activeLabel: `Fetching ${truncate(host, 40)}`,
      label: `Fetched ${truncate(host, 40)}`,
      detail: url,
    };
  }

  if (fallbackTitle && fallbackTitle.trim().length > 0) {
    const clean = truncate(fallbackTitle.trim());
    return {
      activityKind: "tool",
      activeLabel: clean,
      label: clean,
      detail: description !== clean ? description : undefined,
    };
  }

  const pretty = rawName
    .replace(/^mcp__[^_]+__/i, "")
    .replaceAll("_", " ")
    .trim();
  const display = pretty.length > 0 ? pretty : "tool";
  return {
    activityKind: "tool",
    activeLabel: `Running ${display}`,
    label: `Ran ${display}`,
    detail: description,
  };
};
