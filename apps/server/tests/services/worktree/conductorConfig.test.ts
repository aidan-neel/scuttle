import { describe, expect, it } from "bun:test";
import { detectConductor } from "../../../src/services/worktree/conductorConfig.ts";
import { useTempRoot } from "../../support/tempRoot.ts";

const temp = useTempRoot("scuttle-conductor-");
const detect = () => detectConductor(temp.root());

describe("Conductor config", () => {
  it("finds nothing in a repository without one", () => {
    expect(detect()).toEqual({ kind: "none" });
  });

  it("reads scripts from settings.toml", () => {
    temp.write(
      ".conductor/settings.toml",
      '[scripts]\nsetup = "bun install"\nrun = "bun dev --port $CONDUCTOR_PORT"\nrun_mode = "nonconcurrent"\narchive = """\ndropdb shop\n"""\n\n[other]\nkey = 1\n',
    );
    expect(detect()).toEqual({
      kind: "found",
      config: {
        sources: [".conductor/settings.toml"],
        setup: "bun install",
        run: "bun dev --port $CONDUCTOR_PORT",
        runMode: "nonconcurrent",
        archive: "dropdb shop",
      },
    });
  });

  it("lets local settings win, one script at a time", () => {
    temp.write(".conductor/settings.toml", '[scripts]\nsetup = "a"\nrun = "b"\n');
    temp.write(".conductor/settings.local.toml", '[scripts]\nrun = "mine"\n');
    expect(detect()).toMatchObject({
      config: {
        sources: [".conductor/settings.toml", ".conductor/settings.local.toml"],
        setup: "a",
        run: "mine",
      },
    });
  });

  it("takes the first named run script", () => {
    temp.write(
      ".conductor/settings.toml",
      '[scripts.run.web]\ncommand = "bun web"\n[scripts.run.api]\ncommand = "bun api"\n',
    );
    expect(detect()).toMatchObject({ config: { run: "bun web", setup: null } });
  });

  it("reads conductor.json only without settings.toml", () => {
    temp.write(
      "conductor.json",
      JSON.stringify({ scripts: { setup: "old", archive: "bye" }, runScriptMode: "nonconcurrent" }),
    );
    expect(detect()).toMatchObject({
      config: {
        sources: ["conductor.json"],
        setup: "old",
        archive: "bye",
        runMode: "nonconcurrent",
      },
    });
    temp.write(".conductor/settings.toml", '[scripts]\nsetup = "new"\n');
    expect(detect()).toMatchObject({ config: { setup: "new", archive: null } });
  });

  it.each([
    [".conductor/settings.toml", "[scripts\n"],
    [".conductor/settings.toml", "[scripts]\nsetup = 3\n"],
    ["conductor.json", "{ nope"],
    ["conductor.json", '{"scripts":{"setup":["a"]}}'],
  ])("reports an unreadable %s", (source, text) => {
    temp.write(source, text);
    expect(detect()).toMatchObject({ kind: "invalid", source });
  });
});
