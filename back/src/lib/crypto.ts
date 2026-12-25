import bcrypt from "bcrypt"
import crypto from "crypto";
import { config } from "../config";

const SALT_ROUNDS = 10;

export const hashPassword = async (password: string): Promise<string> => {
    return bcrypt.hash(password, SALT_ROUNDS);
}

export const comparePassword = async (password: string, hash: string): Promise<boolean> => {
  return bcrypt.compare(password, hash);
};


// The version at the start lets a later format live next to this one.
const VERSION = "v2";
const TAG_BYTES = 16;

export const encryptToken = (token: string): string => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", config.encryptionKey, iv, { authTagLength: TAG_BYTES });
  const encrypted = Buffer.concat([cipher.update(token), cipher.final()]);
  return [VERSION, ...[iv, cipher.getAuthTag(), encrypted].map((part) => part.toString("base64"))].join(":");
};

/** Throws when the value was changed, or was saved with another key. */
export const decryptToken = (encryptedToken: string): string => {
  const [version, ...parts] = encryptedToken.split(":");
  if (version !== VERSION || parts.length !== 3) {
    throw new Error("A saved secret is in the old format. Run back/scripts/reencrypt-secrets.ts once");
  }
  const [iv, tag, encrypted] = parts.map((part) => Buffer.from(part, "base64"));
  const decipher = crypto.createDecipheriv("aes-256-gcm", config.encryptionKey, iv, { authTagLength: TAG_BYTES });
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString();
};

/** For reencrypt-secrets.ts: takes a secret in any format we ever saved and returns it in the new one. */
export const upgradeSecret = (saved: string, oldKey: string): string => {
  if (saved.startsWith(`${VERSION}:`)) return saved;
  // Delivery company keys were saved as plain text.
  if (!/^[0-9a-f]{32}:(?:[0-9a-f]{32})+$/.test(saved)) return encryptToken(saved);
  const [iv, encrypted] = saved.split(":").map((part) => Buffer.from(part, "hex"));
  const decipher = crypto.createDecipheriv("aes-256-cbc", crypto.scryptSync(oldKey, "salt", 32), iv);
  return encryptToken(Buffer.concat([decipher.update(encrypted), decipher.final()]).toString());
};
