import * as FS from "node:fs";
import * as OS from "node:os";
import * as Path from "node:path";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { makeAppLayer } from "../../src/appLayer.ts";
import { handleApiRequest } from "../../src/httpRoutes.ts";
import {
  SelfDevelopmentService,
  type SelfDevelopmentServiceOptions,
} from "../../src/services/SelfDevelopmentService.ts";
import { ProjectService } from "../../src/services/ProjectService.ts";
import {
  pruneStagedBuilds,
  type SelfDevBuilder,
} from "../../src/services/selfDev/selfDevBuilder.ts";
import { gitSync, makeTempGitRepo } from "./gitRepo.ts";

export const writeFile = (dir: string, file: string, text = "change") => {
  const path = Path.join(dir, file);
  FS.mkdirSync(Path.dirname(path), { recursive: true });
  FS.writeFileSync(path, text);
  return path;
};

export const checkout = (root: string, name: string) => {
  const dir = makeTempGitRepo(root, name, { withCommit: false });
  writeFile(dir, "package.json", JSON.stringify({ name: "scuttle" }));
  writeFile(dir, "apps/web/package.json", "{}");
  writeFile(dir, "apps/server/package.json", "{}");
  gitSync(dir, "add", ".");
  gitSync(dir, "commit", "-qm", "Scuttle");
  return dir;
};

export const fixtureBuilder: SelfDevBuilder = {
  buildStagedWeb: async (_, dir) => {
    writeFile(dir, "index.html", "live");
    return { webDistDir: dir, webBuildId: Path.basename(Path.dirname(dir)), output: "web ok" };
  },
  buildStagedServer: async (_, dir) => ({
    serverScriptPath: writeFile(dir, "server.mjs"),
    output: "server ok",
  }),
  preflightStagedServer: async () => ({ ok: true, output: "healthy" }),
  pruneStagedBuilds,
};

export const tempRoot = () =>
  FS.realpathSync(FS.mkdtempSync(Path.join(OS.tmpdir(), "scuttle-live-")));

export const openSelfDev = async (
  root: string,
  options: SelfDevelopmentServiceOptions = {},
  isDesktop = true,
) => {
  const swaps: (string | null)[] = [];
  const runtime = ManagedRuntime.make(
    makeAppLayer(
      {
        dbPath: ":memory:",
        dataDir: root,
        seedCwdProject: false,
        cloud: { isDesktop },
      },
      undefined,
      { enableCheckInScheduler: false },
      undefined,
      {
        selfDevOptions: {
          builder: fixtureBuilder,
          activeServerGenerationId: null,
          onWebDistChange: (dir) => {
            swaps.push(dir);
            return true;
          },
          ...options,
        },
      },
    ),
  );
  const run = runtime.runPromise;
  const service = await run(SelfDevelopmentService);
  const projects = await run(ProjectService);
  const route = (method: string, path: string, body?: unknown) => {
    const url = new URL("http://localhost/api/self-dev" + path);
    return run(
      handleApiRequest(
        new Request(url.href, {
          method,
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        }),
        url,
      ),
    );
  };
  const project = await run(projects.create({ path: checkout(root, "repo"), name: "Scuttle" }));
  return {
    runtime,
    run,
    service,
    project,
    swaps,
    route,
    enable: () => run(service.updateSettings({ enabled: true })),
  };
};
