import { describe, expect, it } from "vitest";
import { createCipheriv, pbkdf2Sync, createHash } from "node:crypto";
import { decryptChromiumValue } from "../../src/api/browser-cookies";

// Build a Chromium-style "v10" blob the same way Chrome does:
// AES-128-CBC, key = PBKDF2(keychainPassword, "saltysalt", 1003, 16, sha1), IV = 16 spaces,
// plaintext = SHA256(host_key) (32 bytes) || cookie value.
function encryptChromiumValue(keychainPassword: string, hostKey: string, value: string): Buffer {
  const key = pbkdf2Sync(keychainPassword, "saltysalt", 1003, 16, "sha1");
  const plain = Buffer.concat([createHash("sha256").update(hostKey).digest(), Buffer.from(value, "utf8")]);
  const cipher = createCipheriv("aes-128-cbc", key, Buffer.alloc(16, 0x20));
  return Buffer.concat([Buffer.from("v10"), cipher.update(plain), cipher.final()]);
}

describe("decryptChromiumValue", () => {
  it("round-trips a v10 cookie value", () => {
    const key = pbkdf2Sync("fake-keychain-password", "saltysalt", 1003, 16, "sha1");
    const blob = encryptChromiumValue("fake-keychain-password", ".icloud.com", "session=secret123");
    expect(decryptChromiumValue(key, blob)).toBe("session=secret123");
  });

  it("rejects non-v10/v11 blobs", () => {
    const key = pbkdf2Sync("fake", "saltysalt", 1003, 16, "sha1");
    expect(decryptChromiumValue(key, Buffer.from("v20" + "x".repeat(48)))).toBeNull();
  });

  it("returns null when the key is wrong", () => {
    const blob = encryptChromiumValue("real-password", ".icloud.com", "v");
    const wrongKey = pbkdf2Sync("wrong-password", "saltysalt", 1003, 16, "sha1");
    expect(decryptChromiumValue(wrongKey, blob)).toBeNull();
  });
});
