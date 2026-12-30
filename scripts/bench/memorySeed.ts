import type { Database } from "bun:sqlite";

const CODE: ReadonlyArray<readonly [string, string]> = [
  [
    "typescript",
    "export const total = (rows: ReadonlyArray<Row>): number =>\n  rows.reduce((sum, row) => sum + row.cost, 0);\n",
  ],
  ["bash", "bun run check && git push origin HEAD\n"],
  ["python", "def total(rows: list[Row]) -> float:\n    return sum(row.cost for row in rows)\n"],
  ["rust", "fn total(rows: &[Row]) -> f64 {\n    rows.iter().map(|row| row.cost).sum()\n}\n"],
  ["css", ".row { display: grid; gap: 0.5rem; }\n"],
  ["json", '{ "name": "scuttle", "private": true }\n'],
  ["sql", "SELECT id, title FROM threads ORDER BY updated_at DESC LIMIT 20;\n"],
];

const WORDS =
  "the run fix server thread agent value build check return result parses `src/app.ts` image done passed cache reads writes keeps drops window list".split(
    " ",
  );

export interface MemorySeed {
  readonly longThreads: ReadonlyArray<string>;
  readonly threadCount: number;
}

/** Threads shaped like real work: prose, lists, a table, code in several languages and tool output. */
export const seedMemoryThreads = (
  db: Database,
  cwd: string,
  size: { readonly long: number; readonly short: number; readonly turns: number },
): MemorySeed => {
  let state = 11;
  const random = (max: number) => (state = (state * 48271) % 2147483647) % max;
  const prose = (length: number) => {
    let text = "";
    while (text.length < length) text += `${WORDS[random(WORDS.length)]}${random(14) ? " " : ". "}`;
    return text.trim();
  };
  const reply = (turn: number) => {
    const [lang, code] = CODE[turn % CODE.length] ?? CODE[0]!;
    const table = turn % 5 === 0 ? "\n\n| File | Lines |\n| --- | --- |\n| `a.ts` | 12 |\n" : "";
    return `${prose(500)}\n\n- ${prose(60)}\n- ${prose(80)}\n- ${prose(70)}\n\n\`\`\`${lang}\n${code.repeat(1 + random(8))}\`\`\`\n\n${prose(400)}${table}`;
  };
  const longThreads: string[] = [];
  const at = (minutes: number) => new Date(Date.UTC(2026, 11, 1) + minutes * 60_000).toISOString();
  db.transaction(() => {
    db.query(
      "INSERT INTO projects (id, name, path, created_at, updated_at) VALUES ('mem', 'memory', ?1, ?2, ?2)",
    ).run(cwd, at(0));
    const thread = db.query(
      `INSERT INTO threads (id, project_id, project_name, title, runtime, branch, cwd, provider_id,
         provider_kind, model, status_json, created_at, updated_at)
       VALUES (?1, 'mem', 'memory', ?2, 'local', 'main', ?3, 'claude', 'claude', 'claude-opus-5-6',
         '{"kind":"idle"}', ?4, ?4)`,
    );
    const turn = db.query(
      `INSERT INTO turns (id, thread_id, seq, user_message, assistant_message, thinking_text, status,
         started_at, completed_at, duration_ms, model_selection_json)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'completed', ?7, ?7, 42000,
         '{"providerId":"claude","model":"claude-opus-5-6"}')`,
    );
    const activity = db.query(
      `INSERT INTO activities (id, turn_id, thread_id, seq, kind, label, active_label, detail, status,
         started_at, completed_at, duration_ms)
       VALUES (?1, ?2, ?3, ?4, 'command', 'Ran a command', 'Running a command', ?5, 'completed', ?6, ?6, 900)`,
    );
    for (let index = 0; index < size.long + size.short; index += 1) {
      const id = crypto.randomUUID();
      const long = index < size.long;
      if (long) longThreads.push(id);
      thread.run(id, `${long ? "Long" : "Short"} thread ${index + 1}`, cwd, at(10_000 - index));
      for (let seq = 0; seq < (long ? size.turns : 2); seq += 1) {
        const turnId = crypto.randomUUID();
        turn.run(turnId, id, seq, prose(160), reply(seq), prose(700), at(seq));
        for (let step = 0; step < 8; step += 1) {
          activity.run(
            crypto.randomUUID(),
            turnId,
            id,
            step,
            `bun test ${prose(200 + random(1_200))}`,
            at(seq),
          );
        }
      }
    }
  })();
  return { longThreads, threadCount: size.long + size.short };
};

export const streamedReply = (length: number): string => {
  let text = "";
  for (let part = 0; text.length < length; part += 1) {
    const [lang, code] = CODE[part % CODE.length] ?? CODE[0]!;
    text += `The ${WORDS.slice(0, 20).join(" ")}.\n\n- First point\n- Second point\n\n\`\`\`${lang}\n${code.repeat(2)}\`\`\`\n\n`;
  }
  return text;
};
