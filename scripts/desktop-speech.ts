import * as NodeFS from "node:fs";
import { createRequire } from "node:module";
import * as NodePath from "node:path";

export function stageSpeechRuntime(
  root: string,
  server: string,
  platform: NodeJS.Platform,
  arch: string,
) {
  const modules = NodePath.join(server, "node_modules");
  const stage = (from: string, name: string, files = ["."]) => {
    const req = createRequire(NodePath.join(from, "package.json"));
    const dir = NodePath.dirname(req.resolve(`${name}/package.json`));
    for (const file of files) {
      const target = NodePath.join(modules, name, file);
      NodeFS.mkdirSync(NodePath.dirname(target), { recursive: true });
      NodeFS.cpSync(NodePath.join(dir, file), target, {
        recursive: true,
        dereference: true,
        filter: (source) =>
          name !== "koffi" ||
          NodeFS.statSync(source).isDirectory() ||
          /\.(?:c?js|json|txt)$/.test(source),
      });
    }
    return dir;
  };

  const speech = stage(NodePath.join(root, "apps/server"), "transcribe-cpp", [
    "package.json",
    "LICENSE",
    "dist",
  ]);
  const koffi = stage(speech, "koffi", [
    "package.json",
    "LICENSE.txt",
    "index.js",
    "index.cjs",
    "src/koffi",
  ]);
  const backend = platform === "darwin" ? (arch === "arm64" ? "metal" : "cpu") : "cpu-vulkan";
  stage(speech, `@transcribe-cpp/${platform}-${arch}-${backend}`);
  // linuxdeploy scans every ELF, including Koffi's unused musl build. Speech supports glibc only.
  stage(
    koffi,
    `@koromix/koffi-${platform}-${arch}`,
    platform === "linux" ? ["package.json", "index.js", `linux_${arch}`] : undefined,
  );
}
