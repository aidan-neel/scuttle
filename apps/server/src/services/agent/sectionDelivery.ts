import { resolve } from "node:path";
import type { Thread } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import * as Option from "effect/Option";
import { crewDocuments } from "../drive/DriveService.ts";
import { composeContextHash, storedRepoHash, type RepoDelivery } from "./repoDelivery.ts";
import { hashContext } from "./turnContextItems.ts";

const decodeHashes = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)),
);

export function driveSections(thread: Thread, dataDir: string | undefined) {
  const captainThreadId = thread.captain ? thread.id : thread.captainThreadId;
  if (!dataDir || !captainThreadId) return {};
  const documents = crewDocuments(resolve(dataDir, "drive"), {
    projectId: thread.projectId,
    captainThreadId,
    forCaptain: !!thread.captain,
  });
  return Object.fromEntries(
    documents
      .filter(({ text }) => text)
      .map(({ name, file, text }) => ["Drive " + name, ["Scuttle Drive", file, text].join("\n")]),
  );
}

export function planSections(
  sections: Readonly<Record<string, string>>,
  repo: RepoDelivery,
  stored: string | null,
  fresh: boolean,
) {
  const previous: Readonly<Record<string, string>> = fresh
    ? {}
    : Option.getOrElse(decodeHashes(stored?.split("#repo:")[0]), () => ({}));
  const active = Object.entries(sections).filter(([, text]) => text.length > 0);
  const hashes = Object.fromEntries(active.map(([name, text]) => [name, hashContext(text)]));
  const changed = new Set<string>();
  const delta: string[] = [];
  for (const [name, text] of active) {
    if (hashes[name] === previous[name]) continue;
    changed.add(name);
    if (previous[name]) delta.push("Replace the previous " + name + " with the following.");
    delta.push(text);
  }
  for (const name of Object.keys(previous)) {
    if (!Object.hasOwn(hashes, name))
      delta.push("Previous instructions for " + name + " no longer apply.");
  }
  if (fresh || repo.hash !== storedRepoHash(stored))
    delta.push(...repo.sections, ...repo.withdrawal);
  const unconfirmed = { ...previous, ...hashes };
  for (const name of Object.keys(unconfirmed)) {
    if (hashes[name] !== previous[name]) unconfirmed[name] = "unconfirmed";
  }
  const priorRepo = storedRepoHash(stored);
  const pendingRepo = repo.hash === priorRepo ? priorRepo : "r:unconfirmed|s:unconfirmed";
  const unconfirmedHash = composeContextHash(JSON.stringify(unconfirmed), pendingRepo);
  const base = active.length ? JSON.stringify(hashes) : "";
  const hash = composeContextHash(base, repo.hash);
  const freshHash = composeContextHash(base, repo.sections.length ? repo.hash : null);
  return {
    delta,
    full: [...active.map(([, text]) => text), ...repo.sections],
    hash,
    changed,
    effects: {
      ...(hash !== (stored ?? "") || (fresh && hash) ? { contextHash: hash, unconfirmedHash } : {}),
      freshContextHash: freshHash,
    },
  };
}
