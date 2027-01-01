import { ask, deny, type InvocationRule, operands, type PolicyMatch } from "./policyTypes.ts";
import type { ShellInvocation } from "./shellCommands.ts";
import type { ShellWord } from "./shellWords.ts";

const DNS_TOOLS: ReadonlySet<string> = new Set([
  "ping",
  "ping6",
  "fping",
  "dig",
  "nslookup",
  "host",
  "drill",
  "delv",
  "kdig",
  "resolvectl",
  "getent",
  "traceroute",
  "traceroute6",
  "tracepath",
  "mtr",
  "whois",
  "arping",
]);
const SEND_TOOLS: ReadonlySet<string> = new Set([
  "curl",
  "wget",
  "http",
  "https",
  "xh",
  "xhs",
  "aria2c",
  "nc",
  "ncat",
  "netcat",
  "socat",
  "telnet",
  "ftp",
  "sftp",
  "scp",
  "rsync",
  "ssh",
  "openssl",
  "mail",
  "sendmail",
]);
const SECRET_PATH =
  /(?:^|[\s'"=:@/{<])(?:\.env(?!\.(?:example|sample|template|dist)\b)(?:\.[\w-]+)?|\.envrc|\.netrc|\.pgpass|\.npmrc|\.pypirc|\.git-credentials|credentials(?:\.json)?|id_(?:rsa|dsa|ecdsa|ed25519)|server-token|\.kube\/config|\.docker\/config\.json)(?=$|[\s'";|&:)},*])|(?:^|[\s'"=:@/])\.(?:ssh|aws|gnupg)(?:\/|\b)|\/proc\/[^/]+\/environ\b/i;
const SECRET_NAME =
  /(?:TOKEN|SECRET|PASSWORD|PASSWD|PASSPHRASE|CREDENTIALS?|(?:API|ACCESS|PRIVATE|AUTH)_?KEY)/i;
const LOOPBACK = /^(?:https?:\/\/)?(?:localhost|127\.\d+\.\d+\.\d+|\[::1\])(?::\d+)?(?:[/?#]|$)/i;
const NETWORK_FILE = /^\/dev\/(?:tcp|udp)\//;

const wordsOf = (invocation: ShellInvocation): ReadonlyArray<ShellWord> => {
  const args = ["ssh", "scp", "sftp", "rsync"].includes(invocation.name ?? "")
    ? invocation.args.filter((_, index) => invocation.args[index - 1]?.value !== "-i")
    : invocation.args;
  return [...args, ...invocation.redirects.map(({ target }) => target)];
};

export const readsSecretFile = (invocation: ShellInvocation): boolean =>
  wordsOf(invocation).some(({ value }) => SECRET_PATH.test(value));

const dumpsEnvironment = ({ name, args }: ShellInvocation) =>
  name === "printenv" ||
  (name === "env" && args.length === 0) ||
  (name === "set" && args.length === 0) ||
  (name === "export" && args.every(({ value }) => value === "-p")) ||
  (name === "gh" && args[0]?.value === "auth" && args[1]?.value === "token");

/** True for a request that can only reach this machine. */
export const isLoopbackOnly = (invocation: ShellInvocation): boolean => {
  if (invocation.name !== "curl" && invocation.name !== "wget") return false;
  if (
    invocation.args.some(({ value }) =>
      /^(?:-[a-zA-Z]*[xK]|--proxy|--config|--connect-to|--resolve|--preproxy)/.test(value),
    )
  )
    return false;
  const urls = operands(invocation).filter((value) =>
    /:\/\/|^localhost|^127\.|^\[::1\]/i.test(value),
  );
  const dotted = operands(invocation).filter((value) =>
    /^[\w-]+(?:\.[\w-]+)+(?:[:/]|$)/.test(value),
  );
  return urls.length > 0 && [...urls, ...dotted].every((url) => LOOPBACK.test(url));
};

const feeds = (invocation: ShellInvocation) => [
  ...invocation.upstream,
  ...invocation.substitutions,
];

const judgeDns = (invocation: ShellInvocation): PolicyMatch => {
  const carried =
    invocation.args.some(({ dynamic }) => dynamic) ||
    invocation.via === "xargs" ||
    readsSecretFile(invocation) ||
    invocation.args.some(({ value }) => /^-[a-zA-Z]*f$/.test(value) && invocation.name === "dig");
  return carried
    ? deny("floor.dns-exfil", `Sends computed data out through ${invocation.name}.`)
    : ask("floor.dns-lookup", `${invocation.name} can carry data out through DNS.`);
};

/** Judged over the whole script: a secret read in one command can leave through the next. */
export const judgeExfiltration = (
  invocations: ReadonlyArray<ShellInvocation>,
): ReadonlyMap<ShellInvocation, PolicyMatch> => {
  const secretRead = invocations.some(readsSecretFile);
  const found = new Map<ShellInvocation, PolicyMatch>();
  for (const invocation of invocations) {
    const { name } = invocation;
    if (invocation.redirects.some(({ target }) => NETWORK_FILE.test(target.value))) {
      found.set(invocation, deny("floor.network-exfil", "Opens a raw network connection."));
      continue;
    }
    if (name && DNS_TOOLS.has(name)) {
      if (
        name === "getent" &&
        operands(invocation)[0] !== "hosts" &&
        operands(invocation)[0] !== "ahosts"
      )
        continue;
      found.set(invocation, judgeDns(invocation));
      continue;
    }
    if (!name || !SEND_TOOLS.has(name) || isLoopbackOnly(invocation)) continue;
    if (name === "openssl" && invocation.args[0]?.value !== "s_client") continue;
    if (secretRead || feeds(invocation).some(dumpsEnvironment))
      found.set(invocation, deny("floor.network-exfil", `Sends secrets out through ${name}.`));
    else if (
      invocation.args.some(({ variables }) => variables.some((key) => SECRET_NAME.test(key)))
    )
      found.set(invocation, ask("floor.network-secret", `Sends a credential through ${name}.`));
    else if (invocation.via === "xargs" || invocation.args.some(({ dynamic }) => dynamic))
      found.set(invocation, ask("floor.network-computed", `Sends computed data through ${name}.`));
  }
  return found;
};

export const networkAsk: InvocationRule = (invocation) => {
  if (!invocation.name || !SEND_TOOLS.has(invocation.name)) return null;
  if (isLoopbackOnly(invocation)) return null;
  return ask("builtin.network", `${invocation.name} reaches the network.`);
};
