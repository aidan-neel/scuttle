import path from "node:path";
import { allow, ask, type PolicyContext, type PolicyMatch } from "./policyTypes.ts";
import { isWorkspaceWrite } from "./wipeRules.ts";
import { findRisk } from "./riskRules.ts";

export interface ToolRequest {
  readonly kind: "read" | "edit" | "other";
  /** The tool's own name, or the prompt's title when the provider gives none. */
  readonly tool: string;
  readonly detail: string;
  readonly paths: ReadonlyArray<string>;
}

const EDIT_TOOLS =
  /^(?:edit|write|multiedit|notebookedit|create|apply_?patch|str_?replace\w*|(?:edit|write|create|update|patch)_?files?)$/i;
const READ_TOOLS =
  /^(?:read|glob|grep|ls|list|search|find|view|notebookread|bashoutput|todo(?:write|read)|toolsearch|websearch|web_search|task|agent|skill|(?:read|list|search|view|find|get)_?(?:file|files|dir|directory|text|content)s?)$/i;
const READ_ONLY_VERB =
  /(?:^|__|[\s./:-])(?:get|list|read|search|find|view|describe|show|status|count)(?:_\w+)?$/i;
const SCUTTLE_TOOL = /^(?:mcp__scuttle__|scuttle[_:./]|mcp:scuttle$)/;

export const toolName = (title: string): string =>
  title.replace(/^approve\s+(?:mcp\s+tool\s+)?/i, "").trim();

const pathsIn = (detail: string): ReadonlyArray<string> =>
  [...detail.matchAll(/(?:^|[\s"'`(])(~?\/[^\s"'`),]+)/g)].map((match) => match[1]!);

/** Tools that do what a floor-guarded command does. */
export const toolFloor = ({ tool }: ToolRequest): PolicyMatch | null => {
  if (/(?:^|_)(?:pr_merge|merge_(?:pull|merge)_request|merge_pr)$/i.test(tool))
    return ask("floor.merge", "Merges a pull request.");
  if (/branch_protection|ruleset/i.test(tool) && !READ_ONLY_VERB.test(tool))
    return ask("floor.branch-protection", "Changes branch protection.");
  return null;
};

export const judgeTool = (request: ToolRequest, context: PolicyContext): PolicyMatch => {
  const { tool, detail } = request;
  const risk = findRisk([tool, detail, ...request.paths].join("\n"));
  if (risk) return ask("builtin.risk", `Looks like ${risk}.`);
  if (SCUTTLE_TOOL.test(tool)) return allow("builtin.scuttle-tool", "Scuttle's own tool.");

  if (request.kind === "edit" || EDIT_TOOLS.test(tool)) {
    const outside = [...request.paths, ...pathsIn(detail)]
      .map((found) => found.replace(/^~/, context.home))
      .find(
        (found) =>
          path.resolve(found) !== path.resolve(context.cwd) &&
          !isWorkspaceWrite(found, context.cwd, context),
      );
    return outside
      ? ask("builtin.edit-outside", "Edits a file outside the workspace.")
      : allow("builtin.workspace-edit", "Edits files in the workspace.");
  }
  if (request.kind === "read" || READ_TOOLS.test(tool) || READ_ONLY_VERB.test(tool))
    return allow("builtin.read-tool", "Reads without changing anything.");
  return ask("builtin.unknown-tool", "No rule covers this tool.");
};
