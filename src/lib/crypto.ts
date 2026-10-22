import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

// Blob layout: iv (12) | auth tag (16) | ciphertext
const IV_LEN = 12;
const TAG_LEN = 16;

function keyFromEnv(): Buffer {
  const key = Buffer.from(process.env.TOKEN_ENC_KEY ?? "", "base64");
  if (key.length !== 32) throw new Error("TOKEN_ENC_KEY must be 32 bytes, base64-encoded");
  return key;
}

export function encryptSecret(plaintext: string, key = keyFromEnv()): Buffer {
  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
}

export function decryptSecret(blob: Buffer, key = keyFromEnv()): string {
  const decipher = createDecipheriv("aes-256-gcm", key, blob.subarray(0, IV_LEN));
  decipher.setAuthTag(blob.subarray(IV_LEN, IV_LEN + TAG_LEN));
  return Buffer.concat([decipher.update(blob.subarray(IV_LEN + TAG_LEN)), decipher.final()]).toString("utf8");
}
