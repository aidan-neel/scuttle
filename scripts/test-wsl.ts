import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

const files = Bun.spawnSync([
  "git",
  "ls-files",
  "-z",
  "--cached",
  "--others",
  "--exclude-standard",
]);
if (files.exitCode !== 0) throw new Error(files.stderr.toString());
const paths = files.stdout
  .toString()
  .split("\0")
  .filter((path) => path && NodeFS.existsSync(path));
const temp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-tests-"));
try {
  const archive = NodePath.join(temp, "source.tar");
  const packed = Bun.spawnSync(["tar.exe", "-cf", archive, "--no-recursion", "--null", "-T", "-"], {
    stdin: Buffer.from(paths.join("\0") + "\0"),
  });
  if (packed.exitCode !== 0) throw new Error(packed.stderr.toString());
  const tests = Bun.spawn(["wsl.exe", "--exec", "bash", "scripts/test-wsl.sh"], {
    stdin: Bun.file(archive),
    stdout: "inherit",
    stderr: "inherit",
  });
  process.exitCode = await tests.exited;
} finally {
  NodeFS.rmSync(temp, { recursive: true, force: true });
}
