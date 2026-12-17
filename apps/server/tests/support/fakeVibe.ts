import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { ProviderConfig, RuntimeMode } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { HarnessTurnInput } from "../../src/providers/types.ts";
import { vibeAdapter } from "../../src/providers/vibeAdapter.ts";
import { fakeProviderConfig } from "./fakeProvider.ts";
import { makeHarnessInput } from "./harnessInput.ts";

export interface FakeVibeOptions {
  readonly dir: string;
  readonly body: string;
  readonly version?: string | false;
  readonly env?: Record<string, string>;
  readonly vibeHome?: string;
}

export const makeFakeVibe = (options: FakeVibeOptions) => {
  const callsFile = NodePath.join(options.dir, "args");
  const vibeHome = options.vibeHome ?? NodePath.join(options.dir, "vibe-home");
  const script = NodePath.join(options.dir, "fake vibe.ts");
  const version = options.version ?? "vibe 3.0.3";
  const lines = [
    'import { appendFileSync } from "node:fs";',
    "const args = process.argv.slice(2);",
    'appendFileSync(process.env.CALLS, JSON.stringify(args) + "\\n");',
  ];
  if (version !== false) {
    lines.push(
      `if (args[0] === "--version") { console.log(${JSON.stringify(version)}); process.exit(0); }`,
    );
  }
  lines.push(options.body);
  NodeFS.writeFileSync(script, lines.join("\n"));

  const config: ProviderConfig = {
    ...fakeProviderConfig("mistral-vibe", "mistral-vibe", process.execPath),
    launchArgs: '"' + script + '"',
    env: { CALLS: callsFile, MISTRAL_API_KEY: "", VIBE_HOME: vibeHome, ...options.env },
  };

  const decodeArgs = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(Schema.String)));
  const calls = (): ReadonlyArray<ReadonlyArray<string>> => {
    try {
      return NodeFS.readFileSync(callsFile, "utf8")
        .trim()
        .split("\n")
        .filter((line) => line.length > 0)
        .flatMap((line) => {
          const decoded = decodeArgs(line);
          return decoded._tag === "Some" ? [decoded.value] : [];
        });
    } catch {
      return [];
    }
  };

  return {
    dir: options.dir,
    vibeHome,
    script,
    config,
    calls,
    probe: (overrides: Partial<ProviderConfig> = {}) =>
      Effect.runPromise(vibeAdapter.probe({ ...config, ...overrides }, { dataDir: options.dir })),
    turn: (mode: RuntimeMode = "approval-required", overrides: Partial<HarnessTurnInput> = {}) =>
      makeHarnessInput(mode, {
        config,
        cwd: options.dir,
        dataDir: options.dir,
        model: "devstral-2512",
        ...overrides,
      }),
  };
};
