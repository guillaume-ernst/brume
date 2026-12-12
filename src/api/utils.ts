import { createHash, pbkdf2Sync } from "node:crypto";

export type SrpProtocol = "s2k" | "s2k_fo";

/**
 * Derives the SRP password verifier input. For `s2k_fo` (SRP-6a, required by
 * Apple since Oct 2024) the raw SHA-256 hex digest is used; for `s2k` the raw
 * binary digest. Mirrors pyicloud's SrpPassword.encode().
 */
export function hashPassword(
  password: string,
  salt: Buffer,
  iterations: number,
  protocol: SrpProtocol = "s2k",
): Buffer {
  const digest = createHash("sha256").update(password, "utf8").digest();
  const input = protocol === "s2k_fo" ? Buffer.from(digest.toString("hex"), "utf8") : digest;
  return pbkdf2Sync(input, salt, iterations, 32, "sha256");
}

export function getNestedHeader(obj: Record<string, unknown>, key: string): string | undefined {
  if (key in obj) {
    const value = obj[key];
    if (typeof value === "string") return value;
    return undefined;
  }

  for (const k in obj) {
    if (typeof obj[k] === "object" && obj[k] !== null) {
      const result = getNestedHeader(obj[k] as Record<string, unknown>, key);
      if (result !== undefined) {
        return result;
      }
    }
  }

  return undefined;
}
