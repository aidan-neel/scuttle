import { Database } from "bun:sqlite";
import * as FS from "node:fs";
import * as Path from "node:path";

export const lockDesktopDatabase = (dbPath: string) => {
  FS.mkdirSync(Path.dirname(dbPath), { recursive: true });
  const lock = new Database(`${dbPath}.desktop-lock`);
  try {
    lock.exec("BEGIN EXCLUSIVE");
  } catch (cause) {
    lock.close();
    throw new Error("Cannot lock the desktop database. Check for another Scuttle server.", {
      cause,
    });
  }

  return () => lock.close();
};

export const publishDesktopEndpoint = (
  path: string,
  endpoint: { url: string; dbPath: string; version: string; instance: string; token: string },
) => {
  const content = JSON.stringify({ ...endpoint, pid: process.pid });
  const temp = `${path}.${endpoint.instance}.tmp`;
  FS.mkdirSync(Path.dirname(path), { recursive: true });
  FS.writeFileSync(temp, content, { mode: 0o600, flag: "wx" });
  try {
    FS.renameSync(temp, path);
  } finally {
    FS.rmSync(temp, { force: true });
  }

  return () => {
    try {
      if (FS.readFileSync(path, "utf8") === content) FS.unlinkSync(path);
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
    }
  };
};
