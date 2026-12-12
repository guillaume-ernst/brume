import { describe, expect, it } from "vitest";
import { getNestedHeader, hashPassword } from "../../src/api/utils";

describe("getNestedHeader", () => {
  it("finds a header at the top level", () => {
    expect(getNestedHeader({ "x-apple-session-token": "tok" }, "x-apple-session-token")).toBe("tok");
  });

  it("finds a header nested inside response objects", () => {
    const headers = { data: { inner: { scnt: "s-1" } } };
    expect(getNestedHeader(headers, "scnt")).toBe("s-1");
  });

  it("returns undefined for a missing key", () => {
    expect(getNestedHeader({ a: { b: 1 } }, "scnt")).toBeUndefined();
  });

  it("returns undefined for non-string values", () => {
    expect(getNestedHeader({ scnt: 42 }, "scnt")).toBeUndefined();
    expect(getNestedHeader({ scnt: ["x"] }, "scnt")).toBeUndefined();
  });

  it("skips null branches", () => {
    expect(getNestedHeader({ a: null, scnt: "s" }, "scnt")).toBe("s");
  });
});

describe("hashPassword", () => {
  const salt = Buffer.from("c2FsdA==", "base64");

  // Known-answer vectors: pbkdf2(sha256(pw)) vs pbkdf2(hex(sha256(pw)))
  it("s2k derives from the raw sha256 digest", () => {
    expect(hashPassword("correct horse battery staple", salt, 1000, "s2k").toString("hex")).toBe(
      "3a36c62607194225565ff6446e4000ee72bb8e2260e995d32209f5465d93350e",
    );
  });

  it("s2k_fo derives from the hex-encoded sha256 digest (SRP-6a)", () => {
    expect(hashPassword("correct horse battery staple", salt, 1000, "s2k_fo").toString("hex")).toBe(
      "53025cfad8165f2dbbf11c35e151eec4815c1b441afd4ab5f7e74a53aa8fcb82",
    );
  });

  it("s2k and s2k_fo produce different keys for the same password", () => {
    const s2k = hashPassword("pw", salt, 1000, "s2k");
    const s2kFo = hashPassword("pw", salt, 1000, "s2k_fo");
    expect(s2k.equals(s2kFo)).toBe(false);
  });

  it("defaults to s2k when protocol is omitted", () => {
    expect(hashPassword("pw", salt, 1000).equals(hashPassword("pw", salt, 1000, "s2k"))).toBe(true);
  });
});
