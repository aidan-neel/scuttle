import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { type SshConfigHost, SshTarget } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import SSHConfig, { type Directive, type Line, type Section } from "ssh-config";
import { expandHomeDir } from "../../../config.ts";

const isTarget = Schema.is(SshTarget);

const isDirective = (line: Line, param: string): line is Directive =>
  line.type === SSHConfig.DIRECTIVE && line.param.toLowerCase() === param;

const isHostSection = (line: Line): line is Section =>
  isDirective(line, "host") && "config" in line;

const valuesOf = ({ value }: Directive): ReadonlyArray<string> =>
  typeof value === "string" ? [value] : value.map(({ val }) => val);

const firstValue = (lines: ReadonlyArray<Line>, param: string) => {
  const line = lines.find((entry) => isDirective(entry, param));

  return line === undefined ? undefined : valuesOf(line)[0];
};

const parseFile = (path: string): ReadonlyArray<Line> => {
  try {
    return SSHConfig.parse(NodeFS.readFileSync(path, "utf8"));
  } catch {
    return [];
  }
};

/**
 * Lists the hosts named in an ssh config file and the files it includes. It only reads the entries:
 * ssh-config's `compute` can run `Match exec` commands and DNS lookups.
 */
export const readSshConfigHosts = (configPath: string): ReadonlyArray<SshConfigHost> => {
  const directory = NodePath.dirname(configPath);
  const visited = new Set<string>();
  const hosts = new Map<string, SshConfigHost>();

  const addHost = (section: Section) => {
    const user = firstValue(section.config, "user");
    if (user === "git") return;
    const hostName = firstValue(section.config, "hostname");
    for (const alias of valuesOf(section)) {
      if (!isTarget(alias) || hosts.has(alias)) continue;
      const host = hostName?.replaceAll("%h", alias) ?? alias;
      hosts.set(alias, { alias, address: user === undefined ? host : `${user}@${host}` });
    }
  };

  const readFile = (path: string) => {
    if (visited.has(path)) return;
    visited.add(path);
    readLines(parseFile(path));
  };

  const readLines = (lines: ReadonlyArray<Line>) => {
    for (const line of lines) {
      if (isHostSection(line)) {
        addHost(line);
        // ssh reads an Include inside a section only for the hosts that section matches.
        if (valuesOf(line).includes("*")) readLines(line.config);
      } else if (isDirective(line, "include")) {
        for (const pattern of valuesOf(line)) {
          for (const file of NodeFS.globSync(expandHomeDir(pattern), { cwd: directory }).sort()) {
            readFile(NodePath.resolve(directory, file));
          }
        }
      }
    }
  };

  readFile(configPath);

  return [...hosts.values()];
};
