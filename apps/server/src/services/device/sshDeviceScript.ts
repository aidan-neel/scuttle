import { AGENT_DEVICE_TOOL, HUB_TOOL } from "./DeviceToolchain.ts";

export type RemoteDeviceMode = "probe" | "start" | "stop";

export const quoteRemoteArg = (value: string) => `'${value.replaceAll("'", `'"'"'`)}'`;

export const NODE_MISSING_MESSAGE = "Node is missing from the non-interactive SSH PATH";

/** Shell prelude that finds Homebrew, user-local, and Android SDK tools on a non-login SSH shell. */
export const remoteDeviceEnvironment = `export PATH="$HOME/.local/bin:$HOME/.bun/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
if [ -z "$ANDROID_HOME" ]; then
  if [ -n "$ANDROID_SDK_ROOT" ]; then export ANDROID_HOME="$ANDROID_SDK_ROOT";
  elif [ -d "$HOME/Library/Android/sdk" ]; then export ANDROID_HOME="$HOME/Library/Android/sdk";
  elif [ -d "$HOME/Android/Sdk" ]; then export ANDROID_HOME="$HOME/Android/Sdk"; fi
fi
if [ -n "$ANDROID_HOME" ]; then export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"; fi
`;

export const remoteNodeLauncher = `command -v node >/dev/null 2>&1 || { echo "${NODE_MISSING_MESSAGE}" >&2; exit 3; }; exec node`;

const REMOTE_SCRIPT_BODY = String.raw`
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const cp = require('node:child_process');
const root = path.join(os.homedir(), '.scuttle', 'device');
const state = path.join(root, 'hosts', owner);
const agentState = path.join(state, 'agent-device');
const entries = { 'expo-device-hub': ['dist', 'server', 'cli.mjs'], 'agent-device': ['bin', 'agent-device.mjs'] };
const toolDir = (name, version) => path.join(root, 'tools', name, version);
const entryPath = (name, version) => path.join(toolDir(name, version), 'node_modules', name, ...entries[name]);
const run = (command, args, options = {}) => cp.spawnSync(command, args, { encoding: 'utf8', timeout: 30000, ...options });
const read = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const write = (file, value) => { const tmp = file + '.' + process.pid; fs.writeFileSync(tmp, JSON.stringify(value), { mode: 0o600 }); fs.renameSync(tmp, file); };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const installed = (name, version) => {
  try { return fs.readFileSync(path.join(toolDir(name, version), '.install-complete'), 'utf8').trim() === version && fs.existsSync(entryPath(name, version)); }
  catch { return false; }
};
const versionsOf = (name, requiredVersion, runningVersion) => {
  let names = [];
  try { names = fs.readdirSync(path.join(root, 'tools', name)); } catch {}
  const installedVersions = names.filter((v) => /^[0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9.-]+)?$/.test(v) && installed(name, v)).sort();
  return { requiredVersion, installedVersions, runningVersion };
};
const tools = (hub, agent) => ({ hub: versionsOf('expo-device-hub', hubVersion, hub), agent: versionsOf('agent-device', agentVersion, agent) });
const healthy = async (port, route) => { try { return (await fetch('http://127.0.0.1:' + port + route, { signal: AbortSignal.timeout(2000) })).ok; } catch { return false; } };
const freePort = () => new Promise((resolve, reject) => { const s = net.createServer(); s.once('error', reject); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
async function lock(dir) {
  const deadline = Date.now() + 600000;
  while (true) {
    try { fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, 'pid'), String(process.pid)); return () => fs.rmSync(dir, { recursive: true, force: true }); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      let holder = 0;
      try { holder = Number(fs.readFileSync(path.join(dir, 'pid'), 'utf8').trim()); } catch {}
      if (holder > 0 && !alive(holder)) { fs.rmSync(dir, { recursive: true, force: true }); continue; }
      if (Date.now() > deadline) throw Error('Device tools are locked by ' + dir + '. Remove it if no install is running.');
      await sleep(500);
    }
  }
}
async function install(name, version) {
  if (installed(name, version)) return entryPath(name, version);
  const target = toolDir(name, version);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const release = await lock(target + '.lock');
  let staging;
  try {
    if (installed(name, version)) return entryPath(name, version);
    staging = fs.mkdtempSync(path.join(path.dirname(target), '.staging-'));
    const result = run('npm', ['install', '--prefix', staging, '--no-fund', '--no-audit', name + '@' + version], { timeout: 600000, maxBuffer: 16 * 1024 * 1024 });
    if (result.status !== 0) throw Error('Installing ' + name + '@' + version + ' failed: ' + (result.error ? result.error.message : (result.stderr || '').slice(-1500)));
    if (!fs.existsSync(path.join(staging, 'node_modules', name, ...entries[name]))) throw Error('The ' + name + ' install has no entry point.');
    fs.writeFileSync(path.join(staging, '.install-complete'), version + '\n');
    fs.rmSync(target, { recursive: true, force: true });
    fs.renameSync(staging, target);
    return entryPath(name, version);
  } finally {
    if (staging) fs.rmSync(staging, { recursive: true, force: true });
    release();
  }
}
const platforms = () => {
  const ios = process.platform === 'darwin' && run('xcrun', ['simctl', 'help']).status === 0;
  const sdk = process.env.ANDROID_HOME;
  const androidReason = !sdk ? 'Android SDK was not found on the SSH host. Install it or set ANDROID_HOME.'
    : !fs.existsSync(path.join(sdk, 'platform-tools', 'adb')) ? 'Android SDK Platform-Tools are missing from ' + sdk + '.'
    : !fs.existsSync(path.join(sdk, 'emulator', 'emulator')) ? 'Android Emulator is missing from ' + sdk + '.'
    : null;
  return [
    { platform: 'ios', available: ios, reason: ios ? null : 'iOS Simulators need a macOS host with Xcode and a working xcrun simctl.' },
    { platform: 'android', available: androidReason === null, reason: androidReason },
  ];
};
const stopHub = (hub) => {
  if (!hub || !hub.pid || !alive(hub.pid)) return;
  const command = run('ps', ['-o', 'command=', '-p', String(hub.pid)]).stdout || '';
  if (command.includes(hub.entryPath)) { try { process.kill(hub.pid, 'SIGTERM'); } catch {} }
};
const stopAgent = () => {
  const daemon = read(path.join(agentState, 'daemon.json'));
  const entry = entryPath('agent-device', agentVersion);
  if (daemon && fs.existsSync(entry)) run(process.execPath, [entry, 'daemon', 'stop', '--state-dir', agentState], { env: { ...process.env, AGENT_DEVICE_STATE_DIR: agentState } });
};
async function startHub(entry) {
  const hubFile = path.join(state, 'hub.json');
  const current = read(hubFile);
  if (current && current.entryPath === entry && current.token && await healthy(current.port, '/readyz')) return current;
  stopHub(current);
  const port = await freePort();
  const logFile = path.join(state, 'hub.log');
  const log = fs.openSync(logFile, 'w', 0o600);
  const args = [entry, '--port', String(port), '--host', '127.0.0.1', '--require-token', '--hide-sidebar', '--hide-boot-device', ...(process.platform === 'darwin' ? [] : ['--platform', 'android'])];
  const child = cp.spawn(process.execPath, args, { cwd: state, detached: true, stdio: ['ignore', log, log], env: { ...process.env, EXPO_DEVICE_HUB_STATE_DIR: path.join(state, 'hub'), FORCE_COLOR: '0', NO_COLOR: '1' } });
  fs.closeSync(log);
  child.unref();
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    const token = (/\btoken=([\w.~-]+)/.exec(fs.readFileSync(logFile, 'utf8')) || [])[1];
    if (token && await healthy(port, '/readyz')) { const hub = { pid: child.pid, port, token, entryPath: entry }; write(hubFile, hub); return hub; }
    if (child.exitCode !== null) break;
    await sleep(250);
  }
  stopHub({ pid: child.pid, entryPath: entry });
  throw Error('The device hub did not become ready on the SSH host. See ' + logFile + '.');
}
async function startAgent() {
  const entry = await install('agent-device', agentVersion);
  fs.mkdirSync(agentState, { recursive: true, mode: 0o700 });
  let daemon = read(path.join(agentState, 'daemon.json'));
  if (!daemon || !await healthy(daemon.httpPort, '/health')) {
    const env = { ...process.env, AGENT_DEVICE_STATE_DIR: agentState, AGENT_DEVICE_DAEMON_SERVER_MODE: 'http', AGENT_DEVICE_DAEMON_IDLE_TIMEOUT_MS: '0', AGENT_DEVICE_NO_UPDATE_NOTIFIER: '1' };
    delete env.AGENT_DEVICE_DAEMON_BASE_URL; delete env.AGENT_DEVICE_DAEMON_AUTH_TOKEN;
    run(process.execPath, [entry, 'devices', '--json'], { env });
    daemon = read(path.join(agentState, 'daemon.json'));
  }
  if (!daemon || !await healthy(daemon.httpPort, '/health')) throw Error('The agent-device daemon did not start on the SSH host. See ' + agentState + '.');
  return { daemonPort: daemon.httpPort, daemonToken: daemon.token };
}
(async () => {
  const available = platforms();
  if (mode === 'probe') {
    const [major, minor] = process.versions.node.split('.').map(Number);
    if (major < 22 || (major === 22 && minor < 12)) throw Error('Node 22.12 or newer is required on the SSH host; found ' + process.version + '.');
    if (run('npm', ['--version']).status !== 0) throw Error('npm is missing from the non-interactive SSH PATH.');
    console.log(JSON.stringify({ nodePath: process.execPath, platforms: available, tools: tools(null, null) }));
    return;
  }
  fs.mkdirSync(state, { recursive: true, mode: 0o700 });
  if (mode === 'stop') { stopHub(read(path.join(state, 'hub.json'))); fs.rmSync(path.join(state, 'hub.json'), { force: true }); stopAgent(); return; }
  if (!available.some((p) => p.available)) throw Error('No device platform is available on the SSH host. ' + available.map((p) => p.reason).join(' '));
  const hub = await startHub(await install('expo-device-hub', hubVersion));
  const daemon = agent ? await startAgent() : (stopAgent(), {});
  const vendor = path.join(toolDir('expo-device-hub', hubVersion), 'node_modules', 'expo-device-hub', 'vendor', 'serve-sim', 'dist');
  const optional = (file) => fs.existsSync(file) ? file : null;
  console.log(JSON.stringify({
    nodePath: process.execPath, platforms: available, tools: tools(hubVersion, agent ? agentVersion : null),
    hubPort: hub.port, hubToken: hub.token, ...daemon,
    helpers: { serveSimAxSettings: optional(path.join(vendor, 'simax', 'serve-sim-ax-settings')), serveSimCli: optional(path.join(vendor, 'serve-sim.js')) },
  }));
})().catch((error) => { console.error(error.message); process.exitCode = 1; });
`;

/** Node program sent on stdin to the SSH host; it prints one JSON line on success. */
export const remoteDeviceScript = (owner: string, mode: RemoteDeviceMode, agent: boolean) =>
  [
    `const owner = ${JSON.stringify(owner)};`,
    `const mode = ${JSON.stringify(mode)};`,
    `const agent = ${JSON.stringify(agent)};`,
    `const hubVersion = ${JSON.stringify(HUB_TOOL.version)};`,
    `const agentVersion = ${JSON.stringify(AGENT_DEVICE_TOOL.version)};`,
    REMOTE_SCRIPT_BODY,
  ].join("\n");
