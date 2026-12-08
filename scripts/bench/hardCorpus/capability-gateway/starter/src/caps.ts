import { normalizePath } from "./paths.ts";

export interface Capability {
  readonly resource: string;
  readonly actions: ReadonlyArray<string>;
}

const ACTION = /^(\*|[a-z][a-z0-9-]*)$/;

/** A resource is an exact normalized path, or a normalized path followed by `/*`. */
export const isValidCapability = (cap: Capability): boolean => {
  if (typeof cap?.resource !== "string" || !Array.isArray(cap.actions)) return false;
  if (cap.actions.length === 0 || !cap.actions.every((a) => ACTION.test(a))) return false;
  const base = cap.resource.endsWith("/*") ? cap.resource.slice(0, -2) : cap.resource;
  if (base.includes("*")) return false;
  if (base === "") return cap.resource === "/*";
  const normalized = normalizePath(base);
  return normalized.ok && normalized.path === base;
};

const prefixOf = (resource: string): string | null =>
  resource.endsWith("/*") ? resource.slice(0, -2) : null;

const under = (path: string, prefix: string): boolean =>
  prefix === "" ? path.length > 1 : path.startsWith(prefix);

/** Whether a capability resource matches a concrete normalized path. */
export const resourceMatches = (resource: string, path: string): boolean => {
  const prefix = prefixOf(resource);
  return prefix === null ? resource === path : under(path, prefix);
};

const allows = (actions: ReadonlyArray<string>, action: string) =>
  actions.includes("*") || actions.includes(action);

export const permits = (caps: ReadonlyArray<Capability>, action: string, path: string): boolean =>
  caps.some((cap) => allows(cap.actions, action) && resourceMatches(cap.resource, path));

/** Whether `child` grants nothing that `parent` does not: same or fewer actions, same or narrower paths. */
export const covers = (parent: Capability, child: Capability): boolean => {
  const actionsOk =
    parent.actions.includes("*") ||
    child.actions.every((a) => a === "*" || parent.actions.includes(a));
  if (!actionsOk) return false;
  const childPrefix = prefixOf(child.resource);
  if (childPrefix === null) return resourceMatches(parent.resource, child.resource);
  const parentPrefix = prefixOf(parent.resource);
  if (parentPrefix === null) return false;
  return childPrefix === parentPrefix || under(childPrefix, parentPrefix);
};

/** Every child capability must be covered by the parent's capabilities. */
export const attenuates = (
  parent: ReadonlyArray<Capability>,
  child: ReadonlyArray<Capability>,
): boolean =>
  child.every((c) =>
    c.actions.every((action) => parent.some((p) => covers(p, { ...c, actions: [action] }))),
  );

/** Tenant-scoped roles. A subject's permissions are the union of its roles in that tenant. */
export class Roles {
  readonly #roles = new Map<string, ReadonlyArray<Capability>>();
  readonly #assignments = new Map<string, Set<string>>();

  define(tenant: string, role: string, permissions: ReadonlyArray<Capability>): void {
    if (!permissions.every(isValidCapability))
      throw new RangeError(`invalid permission in ${role}`);
    this.#roles.set(
      `${tenant}\u0000${role}`,
      permissions.map((p) => ({ ...p })),
    );
  }

  assign(tenant: string, subject: string, role: string): void {
    if (!this.#roles.has(`${tenant}\u0000${role}`))
      throw new RangeError(`role ${role} is not defined in tenant ${tenant}`);
    const key = `${tenant}\u0000${subject}`;
    const set = this.#assignments.get(key) ?? new Set<string>();
    set.add(role);
    this.#assignments.set(key, set);
  }

  unassign(tenant: string, subject: string, role: string): void {
    this.#assignments.get(`${tenant}\u0000${subject}`)?.delete(role);
  }

  permits(tenant: string, subject: string, action: string, path: string): boolean {
    const roles = this.#assignments.get(`${tenant}\u0000${subject}`) ?? new Set<string>();
    return [...roles].some((role) =>
      permits(this.#roles.get(`${tenant}\u0000${role}`) ?? [], action, path),
    );
  }
}
