import { expect } from "bun:test";
import { execFileSync } from "node:child_process";
import { statSync } from "node:fs";

export function expectPrivate(path: string) {
  if (process.platform === "win32") {
    const account = execFileSync("whoami.exe", { encoding: "utf8" }).trim().toLowerCase();
    const acl = execFileSync("icacls.exe", [path], { encoding: "utf8" })
      .slice(path.length)
      .trim()
      .split(/\r?\n/);
    expect(acl[0]?.toLowerCase()).toContain(account + ":");
    expect(acl[0]).toContain("(F)");
    expect(acl[1]?.trim()).toBe("");
    return;
  }

  const stat = statSync(path);
  expect(stat.mode & 0o777).toBe(stat.isDirectory() ? 0o700 : 0o600);
}
