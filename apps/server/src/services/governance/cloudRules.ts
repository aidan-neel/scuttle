import { deny, type InvocationRule } from "./policyTypes.ts";

const DESTRUCTIVE: ReadonlyMap<string, RegExp> = new Map([
  [
    "aws",
    /(?:^|\s)(?:(?:batch-)?delete|terminate|remove|deregister|purge|destroy)-?[a-z-]*(?:\s|$)|\bs3\s+rb\b|\bs3\s+rm\b|\bs3\s+sync\b.*\s--delete\b/,
  ],
  ["gcloud", /(?:^|\s)delete(?:\s|$)/],
  ["gsutil", /(?:^|\s)(?:rb|rm)(?:\s|$)/],
  ["bq", /(?:^|\s)rm(?:\s|$)/],
  ["az", /(?:^|\s)(?:delete|purge|delete-batch)(?:\s|$)/],
  ["terraform", /(?:^|\s)-?destroy(?:\s|$)|\bstate\s+rm\b/],
  ["tofu", /(?:^|\s)-?destroy(?:\s|$)|\bstate\s+rm\b/],
  ["terragrunt", /(?:^|\s)-?destroy(?:-all)?(?:\s|$)/],
  ["pulumi", /(?:^|\s)destroy(?:\s|$)|\bstack\s+rm\b/],
  ["cdk", /(?:^|\s)destroy(?:\s|$)/],
  ["doctl", /(?:^|\s)(?:delete|destroy|rm)(?:\s|$)/],
  ["hcloud", /(?:^|\s)delete(?:\s|$)/],
  ["linode-cli", /(?:^|\s)(?:delete|rm)(?:\s|$)/],
  ["heroku", /\b(?:apps|addons):destroy\b|\bpg:reset\b/],
  ["fly", /(?:^|\s)(?:destroy|delete)(?:\s|$)/],
  ["flyctl", /(?:^|\s)(?:destroy|delete)(?:\s|$)/],
  ["vercel", /(?:^|\s)(?:remove|rm)(?:\s|$)/],
  ["netlify", /\b\w+:delete\b/],
  ["wrangler", /(?:^|\s)(?:delete|purge)(?:\s|$)/],
  ["railway", /(?:^|\s)(?:delete|down)(?:\s|$)/],
  ["supabase", /(?:^|\s)delete(?:\s|$)|\bdb\s+reset\b.*\s--(?:linked|db-url)\b/],
  ["neonctl", /(?:^|\s)delete(?:\s|$)/],
  ["helm", /(?:^|\s)(?:uninstall|delete)(?:\s|$)/],
  ["rclone", /(?:^|\s)(?:purge|delete)(?:\s|$)/],
  [
    "kubectl",
    /(?:^|\s)delete\s+(?:.*\s)?(?:ns|namespaces?|pv|pvc|persistentvolume\w*|crd|customresourcedefinition\w*|nodes?)(?:[\s/]|$)|(?:^|\s)delete\s.*--all\b/,
  ],
]);

export const cloudFloor: InvocationRule = ({ name, text }) => {
  const pattern = DESTRUCTIVE.get(name ?? "");
  return pattern?.test(text) ? deny("floor.cloud-delete", "Deletes cloud resources.") : null;
};
