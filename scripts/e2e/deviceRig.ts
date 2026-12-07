import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { asRecord, getNumber, isRecord, type JsonRecord } from "./json.ts";

/**
 * Makes this machine look like a device host without Xcode or the Android SDK: a fake SDK whose
 * `adb` and `emulator` do nothing, a fake `xcrun` that logs every call and remembers the
 * appearance, and an installed expo-device-hub whose CLI starts `deviceHubMock.ts`.
 */

const HUB_VERSION = "0.26.2";
const MOCK_ENTRY = NodePath.join(import.meta.dir, "deviceHubMock.ts");

export interface DeviceRig {
  readonly root: string;
  readonly stateDir: string;
  readonly env: Readonly<Record<string, string>>;
  readonly seedHub: (dataDir: string) => void;
  readonly xcrunCalls: () => ReadonlyArray<string>;
  readonly dispose: () => void;
}

const writeExecutable = (path: string, body: string) => {
  NodeFS.mkdirSync(NodePath.dirname(path), { recursive: true });
  NodeFS.writeFileSync(path, body, { mode: 0o755 });
};

const xcrunScript = (stateDir: string) => `#!/bin/sh
state=${JSON.stringify(stateDir)}
printf '%s\\n' "$*" >> "$state/xcrun.log"
if [ "$1" = simctl ] && [ "$2" = ui ]; then
  case "$4" in
    appearance)
      if [ -n "$5" ]; then printf '%s' "$5" > "$state/appearance"
      else cat "$state/appearance" 2>/dev/null || printf light; fi ;;
    content_size) [ -n "$5" ] || printf large ;;
    increase_contrast) [ -n "$5" ] || printf disabled ;;
  esac
fi
exit 0
`;

const hubShim = (stateDir: string) => `import { spawn } from "node:child_process";

const child = spawn(${JSON.stringify(process.execPath)}, [
  ${JSON.stringify(MOCK_ENTRY)},
  "--state",
  ${JSON.stringify(stateDir)},
  ...process.argv.slice(2),
], { stdio: "inherit" });
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => child.kill(signal));
child.on("exit", (code) => process.exit(code ?? 0));
`;

export const prepareDeviceRig = (): DeviceRig => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-e2e-devices-"));
  const sdk = NodePath.join(root, "android-sdk");
  const stateDir = NodePath.join(root, "state");
  NodeFS.mkdirSync(stateDir, { recursive: true });
  writeExecutable(NodePath.join(sdk, "platform-tools", "adb"), "#!/bin/sh\nexit 0\n");
  writeExecutable(NodePath.join(sdk, "emulator", "emulator"), "#!/bin/sh\nexit 0\n");
  writeExecutable(NodePath.join(sdk, "platform-tools", "xcrun"), xcrunScript(stateDir));

  const seedHub = (dataDir: string) => {
    const installDir = NodePath.join(dataDir, "tools", "expo-device-hub", HUB_VERSION);
    const entry = NodePath.join(installDir, "node_modules", "expo-device-hub", "dist", "server");
    NodeFS.mkdirSync(entry, { recursive: true });
    NodeFS.writeFileSync(NodePath.join(entry, "cli.mjs"), hubShim(stateDir));
    NodeFS.writeFileSync(NodePath.join(installDir, ".install-complete"), HUB_VERSION);
  };

  const xcrunCalls = () => {
    try {
      return NodeFS.readFileSync(NodePath.join(stateDir, "xcrun.log"), "utf8").split("\n");
    } catch {
      return [];
    }
  };

  return {
    root,
    stateDir,
    env: { ANDROID_HOME: sdk },
    seedHub,
    xcrunCalls,
    dispose: () => NodeFS.rmSync(root, { recursive: true, force: true }),
  };
};

export interface MockInput {
  readonly tag: number;
  readonly payload: JsonRecord;
}

/** Every input the running mock hub received, read from its unauthenticated test endpoint. */
export const readMockInputs = async (dataDir: string): Promise<ReadonlyArray<MockInput>> => {
  const hubState = NodePath.join(dataDir, "device", "hub.json");
  const port = getNumber(
    asRecord(JSON.parse(NodeFS.readFileSync(hubState, "utf8")), "hub"),
    "port",
    "hub",
  );
  const response = await fetch(`http://127.0.0.1:${port}/__mock/inputs`);
  const body = asRecord(await response.json(), "mock");
  const inputs = Array.isArray(body.inputs) ? body.inputs : [];

  return inputs.map((entry) => {
    const record = asRecord(entry, "mock input");
    return {
      tag: getNumber(record, "tag", "mock input"),
      payload: isRecord(record.payload) ? record.payload : {},
    };
  });
};
