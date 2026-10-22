import { randomBytes } from "node:crypto";
import { describe, expect, test } from "vitest";
import { decryptSecret, encryptSecret } from "./crypto";

const key = randomBytes(32);

describe("encryptSecret / decryptSecret", () => {
  test("round-trips", () => {
    expect(decryptSecret(encryptSecret("1//refresh-token", key), key)).toBe("1//refresh-token");
  });

  test("same plaintext encrypts differently each time", () => {
    expect(encryptSecret("x", key).equals(encryptSecret("x", key))).toBe(false);
  });

  test("rejects tampered ciphertext", () => {
    const blob = encryptSecret("secret", key);
    blob[blob.length - 1]! ^= 1;
    expect(() => decryptSecret(blob, key)).toThrow();
  });

  test("rejects wrong key", () => {
    expect(() => decryptSecret(encryptSecret("secret", key), randomBytes(32))).toThrow();
  });
});
