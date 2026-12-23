import * as NodeFS from "node:fs";
import { createRequire } from "node:module";
import * as NodePath from "node:path";

export interface SpeechRuntimePackages {
  readonly transcribe: string;
  readonly koffi: string;
  readonly backend: string;
  readonly koffiNative: string;
}

export const speechRuntimePackages = (
  platform: NodeJS.Platform,
  arch: string,
): SpeechRuntimePackages => {
  const backend = platform === "darwin" ? (arch === "arm64" ? "metal" : "cpu") : "cpu-vulkan";
  return {
    transcribe: "transcribe-cpp",
    koffi: "koffi",
    backend: `@transcribe-cpp/${platform}-${arch}-${backend}`,
    koffiNative: `@koromix/koffi-${platform}-${arch}`,
  };
};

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

  const packages = speechRuntimePackages(platform, arch);
  const speech = stage(NodePath.join(root, "apps/server"), packages.transcribe, [
    "package.json",
    "LICENSE",
    "dist",
  ]);
  const koffi = stage(speech, packages.koffi, [
    "package.json",
    "LICENSE.txt",
    "index.js",
    "index.cjs",
    "src/koffi",
  ]);
  stage(speech, packages.backend);
  // linuxdeploy scans every ELF, including Koffi's unused musl build. Speech supports glibc only.
  stage(
    koffi,
    packages.koffiNative,
    platform === "linux" ? ["package.json", "index.js", `linux_${arch}`] : undefined,
  );
}
