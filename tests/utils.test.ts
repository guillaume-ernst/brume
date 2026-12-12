import { describe, expect, it } from "vitest";
import { formatTimestamp } from "../src/utils";

describe("formatTimestamp", () => {
  it("formats timestamps as 'd Month y'", () => {
    // Midday local time keeps the calendar day stable in every timezone.
    expect(formatTimestamp(new Date(1970, 0, 1, 12).getTime())).toBe("1 January 1970");
    expect(formatTimestamp(new Date(2023, 10, 14, 12).getTime())).toBe("14 November 2023");
  });
});
