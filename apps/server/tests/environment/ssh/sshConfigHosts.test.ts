import { expect, it } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { readSshConfigHosts } from "../../../src/services/environment/ssh/sshConfigHosts.ts";
import { useTempDirs } from "../../support/tempDirs.ts";

const dirs = useTempDirs();

const writeConfig = (files: Readonly<Record<string, string>>) => {
  const root = dirs.make("scuttle-ssh-config-");
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), content);
  }
  return { root, hosts: () => readSshConfigHosts(join(root, "config")) };
};
const aliases = (config: ReturnType<typeof writeConfig>) =>
  config.hosts().map(({ alias }) => alias);

it("lists each named host once with the address its entry gives", () => {
  const config = writeConfig({
    config: [
      "# work machines",
      "host web db",
      "\tHostname = %h.example.com",
      "\tuser dev",
      'Host "gpu"',
      "  HostName 10.0.0.7",
      "Host pi",
      "Host web",
      "  HostName ignored.example.com",
    ].join("\r\n"),
  });

  expect(config.hosts()).toEqual([
    { alias: "web", address: "dev@web.example.com" },
    { alias: "db", address: "dev@db.example.com" },
    { alias: "gpu", address: "10.0.0.7" },
    { alias: "pi", address: "pi" },
  ]);
});

it("leaves out patterns, Git hosts and names ssh would read as options", () => {
  const config = writeConfig({
    config: "Host *.lan !old dev? -dash real\nHost github.com\n  User git\nHost *\n  User dev\n",
  });

  expect(aliases(config)).toEqual(["real"]);
});

it("follows includes the way ssh does", () => {
  const config = writeConfig({
    config: [
      "Include conf.d/*.conf missing.conf",
      "Host one",
      "  Include only-for-one.conf",
      "Host *",
      "  Include for-all.conf",
    ].join("\n"),
    "conf.d/b.conf": "Host b\nInclude config\n",
    "conf.d/a.conf": "Host a\n",
    "conf.d/skipped.txt": "Host skipped\n",
    "only-for-one.conf": "Host nested\n",
    "for-all.conf": "Include config\nHost shared\n",
  });

  expect(aliases(config)).toEqual(["a", "b", "one", "shared"]);
});

it("never runs commands from the config", () => {
  const { root, hosts } = writeConfig({});
  const marker = join(root, "ran");
  writeFileSync(
    join(root, "config"),
    `Match host gpu exec "echo x > '${marker}'"\n  User dev\nHost gpu\n`,
  );

  expect(hosts()).toEqual([{ alias: "gpu", address: "gpu" }]);
  expect(existsSync(marker)).toBe(false);
});

it("returns nothing when there is no config", () => {
  expect(aliases(writeConfig({}))).toEqual([]);
});
