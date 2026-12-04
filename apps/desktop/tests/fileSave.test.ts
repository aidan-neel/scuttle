import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { DESKTOP_SAVE_FILE_MAX_BYTES } from "@scuttle/contracts";
import * as NodeFS from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  createDesktopFileSaver,
  decodeSaveFileBase64,
  sanitizeDownloadFileName,
  writeUniqueFile,
} from "../src/bun/fileSave.ts";
import { parseHostCommand } from "../src/bun/hostCommand.ts";

let directory = "";

beforeEach(async () => {
  directory = await NodeFS.mkdtemp(NodePath.join(NodeOS.tmpdir(), "scuttle-file-save-"));
});

afterEach(async () => {
  await NodeFS.rm(directory, { recursive: true, force: true });
});

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

describe("sanitizeDownloadFileName", () => {
  it("keeps an ordinary name unchanged", () => {
    expect(sanitizeDownloadFileName("screenshot 2.png")).toBe("screenshot 2.png");
  });

  it("drops every directory part, with either slash", () => {
    expect(sanitizeDownloadFileName("../../.ssh/authorized_keys")).toBe("authorized_keys");
    expect(sanitizeDownloadFileName("..\\..\\Windows\\win.ini")).toBe("win.ini");
    expect(sanitizeDownloadFileName("/etc/passwd")).toBe("passwd");
  });

  it("falls back to a safe name when nothing usable is left", () => {
    expect(sanitizeDownloadFileName("")).toBe("download");
    expect(sanitizeDownloadFileName("..")).toBe("download");
    expect(sanitizeDownloadFileName("images/")).toBe("download");
    expect(sanitizeDownloadFileName("  . ")).toBe("download");
  });

  it("strips leading dots so the file is never hidden", () => {
    expect(sanitizeDownloadFileName(".bashrc")).toBe("bashrc");
  });

  it("replaces control, reserved, and bidi override characters", () => {
    expect(sanitizeDownloadFileName('a\u0000b\nc<d>e:f"g|h?i*j.png')).toBe(
      "a_b_c_d_e_f_g_h_i_j.png",
    );
    expect(sanitizeDownloadFileName("invoice‮gnp.exe")).toBe("invoice_gnp.exe");
  });

  it("prefixes Windows device names", () => {
    expect(sanitizeDownloadFileName("CON")).toBe("_CON");
    expect(sanitizeDownloadFileName("nul.png")).toBe("_nul.png");
    expect(sanitizeDownloadFileName("console.png")).toBe("console.png");
  });

  it("caps long names at 200 bytes and keeps the extension", () => {
    const long = sanitizeDownloadFileName(`${"界".repeat(150)}.png`);

    expect(Buffer.byteLength(long, "utf8")).toBeLessThanOrEqual(200);
    expect(long.endsWith(".png")).toBe(true);
  });
});

describe("writeUniqueFile", () => {
  it("writes the exact bytes into the directory", async () => {
    const saved = await writeUniqueFile({ directory, fileName: "shot.png", bytes: PNG_BYTES });

    expect(saved).toEqual({ path: NodePath.join(directory, "shot.png"), fileName: "shot.png" });
    expect(new Uint8Array(await NodeFS.readFile(saved.path))).toEqual(PNG_BYTES);
  });

  it("adds a numbered suffix instead of overwriting an existing file", async () => {
    await NodeFS.writeFile(NodePath.join(directory, "shot.png"), "keep me");

    const first = await writeUniqueFile({ directory, fileName: "shot.png", bytes: PNG_BYTES });
    const second = await writeUniqueFile({ directory, fileName: "shot.png", bytes: PNG_BYTES });

    expect(first.fileName).toBe("shot (1).png");
    expect(second.fileName).toBe("shot (2).png");
    expect(await NodeFS.readFile(NodePath.join(directory, "shot.png"), "utf8")).toBe("keep me");
  });

  it("keeps a traversal name inside the directory", async () => {
    const saved = await writeUniqueFile({
      directory,
      fileName: "../../escape.png",
      bytes: PNG_BYTES,
    });

    expect(NodePath.dirname(saved.path)).toBe(directory);
    expect(saved.fileName).toBe("escape.png");
  });

  it("creates the directory when it is missing", async () => {
    const nested = NodePath.join(directory, "Downloads");
    const saved = await writeUniqueFile({
      directory: nested,
      fileName: "a.png",
      bytes: PNG_BYTES,
    });

    expect(saved.path).toBe(NodePath.join(nested, "a.png"));
  });
});

describe("decodeSaveFileBase64", () => {
  it("decodes valid base64", () => {
    expect(decodeSaveFileBase64(Buffer.from(PNG_BYTES).toString("base64"))).toEqual(
      Buffer.from(PNG_BYTES),
    );
  });

  it("rejects text that is not base64", () => {
    expect(() => decodeSaveFileBase64("not base64!")).toThrow("not valid base64");
    expect(() => decodeSaveFileBase64("abc")).toThrow("not valid base64");
  });

  it("rejects data over the size limit", () => {
    const tooBig = Buffer.alloc(DESKTOP_SAVE_FILE_MAX_BYTES + 3).toString("base64");

    expect(() => decodeSaveFileBase64(tooBig)).toThrow("larger than the 32 MB");
  });
});

describe("createDesktopFileSaver", () => {
  it("decodes the payload and saves it under a sanitized name", async () => {
    const saver = createDesktopFileSaver({ directory });
    const saved = await saver.save({
      fileName: "../image.png",
      base64: Buffer.from(PNG_BYTES).toString("base64"),
    });

    expect(saved.path).toBe(NodePath.join(directory, "image.png"));
    expect(new Uint8Array(await NodeFS.readFile(saved.path))).toEqual(PNG_BYTES);
  });
});

describe("parseHostCommand file.save", () => {
  it("accepts a well-formed request", () => {
    expect(
      parseHostCommand({ kind: "file.save", requestId: "save-1", fileName: "a.png", base64: "" }),
    ).toEqual({ kind: "file.save", requestId: "save-1", fileName: "a.png", base64: "" });
  });

  it("drops a request with no id and flags a bad request that has one", () => {
    expect(parseHostCommand({ kind: "file.save", fileName: "a.png", base64: "" })).toBeNull();
    expect(
      parseHostCommand({ kind: "file.save", requestId: "s", fileName: 3, base64: "" }),
    ).toEqual({ kind: "file.save.invalid", requestId: "s" });
  });

  it("flags a payload longer than the size limit allows", () => {
    const base64 = "A".repeat(Math.ceil(DESKTOP_SAVE_FILE_MAX_BYTES / 3) * 4 + 4);

    expect(
      parseHostCommand({ kind: "file.save", requestId: "s", fileName: "a.png", base64 }),
    ).toEqual({ kind: "file.save.invalid", requestId: "s" });
  });
});
