import { describe, expect, it } from "vitest";
import { getNestedHeader } from "../../src/api/utils";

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
