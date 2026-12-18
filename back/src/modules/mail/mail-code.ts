import crypto from "crypto";
import { redis } from "../../config";

export const MAIL_CODE_TTL_SECONDS = 15 * 60;

// Short-lived indirection keeps plaintext OTPs out of BullMQ job payloads.
export async function storeMailCode(code: string): Promise<string> {
  const ref = crypto.randomUUID();
  await redis.set(`mail-code:${ref}`, code, { EX: MAIL_CODE_TTL_SECONDS });
  return ref;
}

export async function readMailCode(ref: string): Promise<string | null> {
  return redis.get(`mail-code:${ref}`);
}

export async function clearMailCode(ref: string): Promise<void> {
  await redis.del(`mail-code:${ref}`);
}
