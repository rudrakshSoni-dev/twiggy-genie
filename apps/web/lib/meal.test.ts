import { describe, expect, it } from "vitest";
import { mealContext, mealSlot } from "./meal";

describe("meal slots", () => {
  it("maps hours to meals, wrapping late night past midnight", () => {
    expect([5, 6, 10, 11, 15, 19, 22, 23, 0].map(mealSlot)).toEqual([
      "late night",
      "breakfast",
      "breakfast",
      "lunch",
      "evening snacks",
      "dinner",
      "dinner",
      "late night",
      "late night",
    ]);
  });

  it("describes the time in IST whatever the server timezone", () => {
    // 07:40 UTC on a Saturday is 13:10 IST.
    expect(mealContext(new Date("2026-12-26T07:40:00Z"))).toMatch(/^Now: Saturday 13:10 IST, lunch time\./);
    expect(mealContext(new Date("2026-12-26T18:00:00Z"))).toMatch(/^Now: Saturday 23:30 IST, late night time\./);
  });
});
