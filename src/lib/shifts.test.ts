import { describe, expect, it } from "vitest";
import { countsToward, shiftOf } from "./shifts";

describe("shiftOf", () => {
  it("splits day, mid and night by start time", () => {
    expect(shiftOf(10 * 60 + 30)).toBe("day");
    expect(shiftOf(13 * 60 + 59)).toBe("day");
    expect(shiftOf(14 * 60)).toBe("mid");
    expect(shiftOf(15 * 60)).toBe("mid");
    expect(shiftOf(15 * 60 + 59)).toBe("mid");
    expect(shiftOf(16 * 60)).toBe("night");
    expect(shiftOf(17 * 60)).toBe("night");
  });
  it("counts a mid toward both minimums and day or night toward their own", () => {
    expect(countsToward("mid")).toEqual(["day", "night"]);
    expect(countsToward("day")).toEqual(["day"]);
    expect(countsToward("night")).toEqual(["night"]);
  });
});
