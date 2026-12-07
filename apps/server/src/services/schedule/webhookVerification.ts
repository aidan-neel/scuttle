import * as Crypto from "node:crypto";

export const WEBHOOK_SIGNATURE_HEADER = "x-scuttle-signature";
const SIGNATURE_PREFIX = "sha256=";

const digest = (value: string | Uint8Array) => Crypto.createHash("sha256").update(value).digest();

export const constantTimeEquals = (a: string | Uint8Array, b: string | Uint8Array): boolean =>
  Crypto.timingSafeEqual(digest(a), digest(b));

export const signWebhookBody = (secret: string, body: Uint8Array): string =>
  `${SIGNATURE_PREFIX}${Crypto.createHmac("sha256", secret).update(body).digest("hex")}`;

const bearerToken = (authorization: string | null): string | null =>
  /^Bearer\s+(\S+)$/i.exec(authorization?.trim() ?? "")?.[1] ?? null;

export const verifyWebhookRequest = (input: {
  readonly secret: string;
  readonly authorization: string | null;
  readonly signature: string | null;
  readonly body: Uint8Array;
}): boolean => {
  const token = bearerToken(input.authorization);
  if (token !== null) return constantTimeEquals(token, input.secret);

  const signature = input.signature?.trim().toLowerCase();
  if (!signature?.startsWith(SIGNATURE_PREFIX)) return false;

  return constantTimeEquals(signature, signWebhookBody(input.secret, input.body));
};
