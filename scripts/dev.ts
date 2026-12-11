import * as NodePath from "node:path";
import { devServerOptions, superviseDevServer } from "./dev-server-supervisor.ts";
import { runTogether } from "./run-together.ts";

superviseDevServer(devServerOptions(NodePath.resolve(import.meta.dir, ".."), process.env));
await runTogether([["bun", "--filter", "@scuttle/web", "dev"]]);
