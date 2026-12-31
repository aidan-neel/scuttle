// Times image deletion over HTTP against an isolated server, with /api/health polled alongside.
// bun scripts/bench/imageDelete.ts --side before=<checkout> --side after=. [--turns 100000] [--rounds 5] [--cold]
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { parseArgs } from "node:util";
import { readServerToken } from "../../apps/server/src/auth/serverToken.ts";
import { PNG, SENTINEL_ID, seedDataDir } from "./seedTurns.ts";

const { values } = parseArgs({
  options: {
    side: { type: "string", multiple: true },
    turns: { type: "string", default: "100000" },
    rounds: { type: "string", default: "5" },
    cold: { type: "boolean", default: false },
  },
});
const sides = (values.side ?? ["after=."]).map((entry) => {
  const [name = "", checkout = "."] = entry.split("=");
  return { name, checkout: NodePath.resolve(checkout) };
});
const turns = Number(values.turns);
const rounds = Number(values.rounds);
const workDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-bench-"));

const seedDir = NodePath.join(workDir, "seed");
seedDataDir(seedDir, turns);
console.error(`seeded ${turns} turns`);
const dbBytes = NodeFS.statSync(NodePath.join(seedDir, "state.sqlite")).size;

const startServer = async (side: (typeof sides)[number]) => {
  const dataDir = NodePath.join(workDir, side.name);
  NodeFS.cpSync(seedDir, dataDir, { recursive: true });
  const proc = Bun.spawn(["bun", NodePath.join(side.checkout, "apps/server/src/main.ts")], {
    cwd: dataDir,
    env: {
      PATH: process.env.PATH ?? "",
      HOME: NodePath.join(dataDir, "home"),
      SCUTTLE_DATA_DIR: dataDir,
      SCUTTLE_DB_PATH: NodePath.join(dataDir, "state.sqlite"),
      SCUTTLE_PORT: "0",
      SCUTTLE_SEED_CWD_PROJECT: "0",
    },
    stdout: "pipe",
    stderr: Bun.file(NodePath.join(workDir, `${side.name}.log`)),
  });
  const reader = proc.stdout.getReader();
  let output = "";
  while (!/SCUTTLE_SERVER_READY .*\n/.test(output)) {
    const { value, done } = await reader.read();
    if (done) throw new Error(`${side.name} server exited; see ${workDir}/${side.name}.log`);
    output += new TextDecoder().decode(value);
  }
  void (async () => {
    while (!(await reader.read()).done);
  })();
  const url = /"url":"([^"]+)"/.exec(output)![1]!;
  return { ...side, dataDir, proc, url, token: readServerToken(dataDir) };
};
type Server = Awaited<ReturnType<typeof startServer>>;

const request = async (
  server: Server,
  method: string,
  path: string,
  expected: number,
  body?: unknown,
) => {
  const image = body instanceof Uint8Array;
  const response = await fetch(`${server.url}${path}`, {
    method,
    headers: {
      "Content-Type": image ? "image/png" : "application/json",
      ...(server.token === null ? {} : { Authorization: `Bearer ${server.token}` }),
    },
    ...(body === undefined ? {} : { body: image ? body : JSON.stringify(body) }),
  });
  const text = await response.text();
  if (response.status !== expected) {
    throw new Error(`${server.name} ${method} ${path}: ${response.status} ${text.slice(0, 300)}`);
  }
  return text ? (JSON.parse(text) as { readonly id: string }) : { id: "" };
};

const upload = async (server: Server, count: number) => {
  const ids: string[] = [];
  for (let i = 0; i < count; i++) {
    ids.push((await request(server, "POST", "/api/attachments", 201, PNG)).id);
  }
  return ids;
};

const expectFiles = (server: Server, ids: ReadonlyArray<string>, present: boolean) => {
  for (const id of ids) {
    const path = NodePath.join(server.dataDir, "attachments", `${id}.png`);
    if (NodeFS.existsSync(path) !== present) {
      throw new Error(`${server.name}: ${id} should ${present ? "exist" : "be gone"}`);
    }
  }
};

const results = new Map<string, { op: number[]; health: number[] }>();

const timed = async <A>(server: Server, label: string, operation: () => Promise<A>) => {
  if (values.cold) {
    const db = NodePath.join(server.dataDir, "state.sqlite");
    Bun.spawnSync(["dd", `if=${db}`, "iflag=nocache", "count=0", "status=none"]);
  }
  let running = true;
  let slowest = 0;
  const poll = async () => {
    while (running) {
      const start = performance.now();
      await request(server, "GET", "/api/health", 200);
      slowest = Math.max(slowest, performance.now() - start);
      await Bun.sleep(5);
    }
  };
  const polling = poll();
  await Bun.sleep(20);
  const start = performance.now();
  const value = await operation();
  const elapsed = performance.now() - start;
  running = false;
  await polling;
  const key = `${label}\t${server.name}`;
  const entry = results.get(key) ?? { op: [], health: [] };
  entry.op.push(elapsed);
  entry.health.push(slowest);
  results.set(key, entry);
  return value;
};

const round = async (server: Server, index: number) => {
  const [single = ""] = await upload(server, 1);
  await timed(server, "discard 1", () =>
    request(server, "DELETE", `/api/attachments/${single}`, 204),
  );
  expectFiles(server, [single], false);

  await timed(server, "refuse 1 linked by the last turn", () =>
    request(server, "DELETE", `/api/attachments/${SENTINEL_ID}`, 409),
  );
  expectFiles(server, [SENTINEL_ID], true);

  const drafts = await upload(server, 20);
  await timed(server, "discard 20 at once", () =>
    Promise.all(drafts.map((id) => request(server, "DELETE", `/api/attachments/${id}`, 204))),
  );
  expectFiles(server, drafts, false);

  const path = NodePath.join(server.dataDir, `repo-${index}`);
  NodeFS.mkdirSync(path);
  Bun.spawnSync(["git", "init", "-q", path]);
  const project = await request(server, "POST", "/api/projects", 201, { path, name: `p${index}` });
  const agents: Array<{ readonly id: string }> = [];
  for (let i = 0; i < 5; i++) {
    const body = { projectId: project.id, name: `agent ${i}` };
    agents.push(await request(server, "POST", "/api/agents", 201, body));
  }
  const create = (agentId: string, attachmentIds: ReadonlyArray<string>) =>
    request(server, "POST", `/api/agents/${agentId}/issues`, 201, { title: "i", attachmentIds });

  const own = await upload(server, 20);
  const issue = await timed(server, "create issue, 20 images", () => create(agents[0]!.id, own));
  await timed(server, "delete issue, 20 images", () =>
    request(server, "DELETE", `/api/agents/${agents[0]!.id}/issues/${issue.id}`, 204),
  );
  expectFiles(server, own, false);

  const owned: string[] = [];
  for (const agent of agents) {
    const images = await upload(server, 20);
    await create(agent.id, images);
    owned.push(...images);
  }
  expectFiles(server, owned, true);
  await timed(server, "delete project, 100 images on 5 agents", () =>
    request(server, "DELETE", `/api/projects/${project.id}`, 204),
  );
  expectFiles(server, owned, false);
};

const loads = new Map<string, number[]>();
const servers: Server[] = [];
try {
  for (const side of sides) {
    const start = performance.now();
    servers.push(await startServer(side));
    console.error(`${side.name} ready after ${((performance.now() - start) / 1000).toFixed(1)} s`);
  }
  for (let index = 0; index < rounds; index++) {
    for (const server of servers) {
      const startLoad = NodeOS.loadavg()[0]!;
      const start = performance.now();
      await round(server, index);
      const endLoad = NodeOS.loadavg()[0]!;
      loads.set(server.name, [...(loads.get(server.name) ?? []), startLoad, endLoad]);
      const seconds = ((performance.now() - start) / 1000).toFixed(1);
      console.error(
        `round ${index + 1}/${rounds} ${server.name}: ${seconds} s, load ${startLoad.toFixed(2)} -> ${endLoad.toFixed(2)}`,
      );
    }
  }
} finally {
  for (const server of servers) {
    server.proc.kill();
    await server.proc.exited;
  }
  NodeFS.rmSync(workDir, { recursive: true, force: true });
}

const summary = (samples: ReadonlyArray<number>, digits = 0) => {
  const sorted = [...samples].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)]!;
  return `${median.toFixed(digits)} (${sorted[0]!.toFixed(digits)}-${sorted.at(-1)!.toFixed(digits)})`;
};
const cpu = NodeOS.cpus()[0]?.model.trim();
console.log(
  `${turns} turns, ${(dbBytes / 1e9).toFixed(2)} GB, ${rounds} rounds, ${values.cold ? "page cache dropped before each operation" : "warm page cache"}; ${cpu}, ${NodeOS.cpus().length} threads, ${NodeOS.release()}, Bun ${Bun.version}`,
);
console.log("| operation | side | ms, median (range) | slowest /api/health ms, median (range) |");
console.log("|---|---|---|---|");
for (const [key, { op, health }] of [...results].sort(([a], [b]) => a.localeCompare(b))) {
  console.log(`| ${key.replace("\t", " | ")} | ${summary(op)} | ${summary(health)} |`);
}
for (const [name, samples] of loads) {
  console.log(
    `${name}: 1-minute load average at the start and end of its rounds, ${summary(samples, 2)}`,
  );
}
