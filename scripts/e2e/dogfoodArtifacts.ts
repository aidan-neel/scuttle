import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { getThreadDetail, threadOf, turnsOf } from "./fixtures.ts";
import type { Harness } from "./harness.ts";
import { getString, type JsonRecord, records } from "./json.ts";

const SERVER_LOGS = ["server.log", "server.stderr.log"];

const renderTranscript = (detail: JsonRecord): string => {
  const thread = threadOf(detail);
  const lines = [`# ${getString(thread, "title")} (${getString(thread, "id")})`, ""];
  for (const turn of turnsOf(detail)) {
    lines.push(`## User (${String(turn.status)})`, "", String(turn.userMessage), "");
    for (const activity of records(turn.activities, "activities")) {
      lines.push(
        `- [${String(activity.status)}] ${String(activity.label)}${activity.detail ? ` — ${String(activity.detail).slice(0, 200)}` : ""}`,
      );
    }
    lines.push("", "## Assistant", "", String(turn.assistantMessage), "");
    if (typeof turn.error === "string") lines.push(`> error: ${turn.error}`, "");
  }
  return lines.join("\n");
};

export interface RunArtifactsInput {
  readonly h: Harness;
  readonly outDir: string;
  readonly agentId: string;
  readonly threadIds: ReadonlyArray<string>;
  readonly frictionReports: ReadonlyArray<string>;
  readonly eventCount: number;
}

export const saveRunArtifacts = async (input: RunArtifactsInput) => {
  const { h, outDir, agentId } = input;
  const write = (name: string, content: string) =>
    NodeFS.writeFileSync(NodePath.join(outDir, name), content);
  write("friction.md", input.frictionReports.join("\n\n"));
  const transcripts: string[] = [];
  for (const id of input.threadIds) {
    const detail = await getThreadDetail(h, id);
    write(`thread-${id}.json`, JSON.stringify(detail, null, 2));
    transcripts.push(renderTranscript(detail));
  }
  write("transcript.md", transcripts.join("\n\n---\n\n"));
  const agentDetail = await h.apiOk("GET", `/api/agents/${agentId}`);
  const prWatches = await h.apiOk("GET", "/api/pr-watches");
  const issueActivities = [];
  for (const issue of records(await h.apiOk("GET", `/api/agents/${agentId}/issues`), "issues")) {
    const path = `/api/agents/${agentId}/issues/${getString(issue, "id")}/activities`;
    issueActivities.push({ issue, activities: await h.apiOk("GET", path) });
  }
  write(
    "state.json",
    JSON.stringify(
      { agentDetail, prWatches, issueActivities, eventCount: input.eventCount },
      null,
      2,
    ),
  );
};

// The harness deletes its temp dir on stop, so logs have to be copied out first.
export const saveServerLogs = (h: Harness, outDir: string) => {
  for (const name of SERVER_LOGS) {
    const source = NodePath.join(h.tempRoot, name);
    if (NodeFS.existsSync(source)) NodeFS.copyFileSync(source, NodePath.join(outDir, name));
  }
};
