import type { Database } from "bun:sqlite";
import { DismissalPattern, type ReviewFinding } from "@scuttle/contracts";
import type { ProjectId } from "@scuttle/shared/ids";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const STOP_WORDS = new Set(
  "a an and are as at be by can could for from has have in into is it its may might missing not of on or should that the this to use used when will with without".split(
    " ",
  ),
);
const SAME_TITLE = 0.6;
const PROJECT_WIDE_AFTER = 2;

const decodePattern = Schema.decodeUnknownOption(Schema.fromJsonString(DismissalPattern));

type FindingShape = Pick<ReviewFinding, "category" | "filePath" | "severity" | "title">;

const titleWords = (title: string): string[] => {
  const words = title.toLowerCase().match(/[a-z0-9_]+/g) ?? [];
  return [...new Set(words.filter((word) => word.length > 2 && !STOP_WORDS.has(word)))].toSorted();
};

const overlap = (a: ReadonlyArray<string>, b: ReadonlyArray<string>): number => {
  const shared = a.filter((word) => b.includes(word)).length;
  const all = new Set([...a, ...b]).size;
  return all === 0 ? 0 : shared / all;
};

const similar = (pattern: DismissalPattern, finding: FindingShape): boolean =>
  pattern.category === finding.category &&
  overlap(pattern.words, titleWords(finding.title)) >= SAME_TITLE;

/** One dismissal quiets a file. A repeated one quiets the project, except for serious security. */
export const isDismissedNoise = (
  patterns: ReadonlyArray<DismissalPattern>,
  finding: FindingShape,
): boolean => {
  if (finding.category === "security" && finding.severity === "high") return false;
  return patterns.some(
    (pattern) =>
      similar(pattern, finding) &&
      (pattern.count >= PROJECT_WIDE_AFTER || pattern.files.includes(finding.filePath)),
  );
};

export const makeDismissalStore = (db: Database) => {
  const list = (projectId: ProjectId): DismissalPattern[] =>
    db
      .query<{ readonly pattern_json: string }, [string]>(
        "SELECT pattern_json FROM review_dismissals WHERE project_id = ?",
      )
      .all(projectId)
      .flatMap((row) => Option.toArray(decodePattern(row.pattern_json)));

  const forget = (projectId: ProjectId, finding: FindingShape) => {
    for (const pattern of list(projectId)) {
      if (!similar(pattern, finding)) continue;
      db.query("DELETE FROM review_dismissals WHERE project_id = ? AND pattern_key = ?").run(
        projectId,
        pattern.key,
      );
    }
  };

  const learn = (projectId: ProjectId, finding: FindingShape) => {
    const words = titleWords(finding.title);
    if (words.length === 0) return;
    const known = list(projectId).find((pattern) => similar(pattern, finding));
    const pattern: DismissalPattern = {
      projectId,
      key: known?.key ?? `${finding.category}:${words.join("-")}`,
      category: finding.category,
      words: known?.words ?? words,
      files: [...new Set([...(known?.files ?? []), finding.filePath])],
      count: (known?.count ?? 0) + 1,
      updatedAt: new Date().toISOString(),
    };
    db.query(
      `INSERT INTO review_dismissals (project_id, pattern_key, pattern_json) VALUES (?, ?, ?)
       ON CONFLICT(project_id, pattern_key) DO UPDATE SET pattern_json = excluded.pattern_json`,
    ).run(projectId, pattern.key, JSON.stringify(pattern));
  };

  return { list, learn, forget };
};
