const CREDENTIAL_SEGMENTS = new Set([
  ".ssh",
  ".aws",
  ".gnupg",
  ".azure",
  ".kube",
  ".docker",
  ".password-store",
  ".netrc",
]);

const ENV_TEMPLATES = new Set([".env.example", ".env.sample"]);

/** True for env files and anything inside a credential folder, whatever the letter case. */
export const isSensitivePath = (path: string): boolean => {
  const segments = path.toLowerCase().split(/[\\/]/);
  const name = segments.at(-1) ?? "";
  const isEnvFile = name.startsWith(".env") && !ENV_TEMPLATES.has(name);

  return isEnvFile || segments.some((segment) => CREDENTIAL_SEGMENTS.has(segment));
};
