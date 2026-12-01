import { describe, expect, it } from "vitest";
import { proposeChanges, type EngineInput, type Person, type TemplateShift } from "./propose";

const POSITIONS = [
  { id: 1, name: "Server", isFoh: true },
  { id: 2, name: "Host", isFoh: true },
  { id: 3, name: "Bartender", isFoh: true },
];
const DEFS = Array.from({ length: 7 }, (_, weekday) => [
  { weekday, shift: "day" as const, startMin: 630, endMin: 1050 },
  { weekday, shift: "night" as const, startMin: 1020, endMin: weekday === 5 || weekday === 6 ? 1470 : 1320 },
]).flat();

const person = (id: number, name: string, positions: number[], wage = 15, extra: Partial<Person> = {}): Person => ({
  id,
  name,
  active: true,
  isManager: false,
  positions: new Set(positions),
  wage: new Map(positions.map((p) => [p, wage])),
  ...extra,
});
const night = (weekday: number, positionId: number, employeeId: number): TemplateShift => ({ weekday, shift: "night", startMin: 1020, endMin: 1320, positionId, employeeId });
const day = (weekday: number, positionId: number, employeeId: number): TemplateShift => ({ weekday, shift: "day", startMin: 630, endMin: 1050, positionId, employeeId });

// Week of Monday 2026-12-07. Tuesday is 12-08, Wednesday 12-09.
const base = (over: Partial<EngineInput>): EngineInput => ({
  weekStart: "2026-12-07",
  positions: POSITIONS,
  people: [],
  template: [],
  shiftDefs: DEFS,
  minimums: new Map(),
  unavailable: [],
  timeOff: [],
  revenue: () => 100000,
  ...over,
});

describe("proposeChanges", () => {
  it("removes every shift on a closed day", () => {
    const r = proposeChanges(base({ weekStart: "2026-11-23", people: [person(1, "Ann", [1])], template: [night(4, 1, 1)] })); // Thu 11-26 is Thanksgiving
    expect(r.changes).toHaveLength(1);
    expect(r.changes[0]).toMatchObject({ kind: "remove", date: "2026-11-26", reason: "Closed for Thanksgiving" });
    expect(r.shifts).toHaveLength(0);
  });

  it("replaces an unavailable person with an available, qualified one (a swap)", () => {
    const r = proposeChanges(
      base({
        people: [person(1, "Ann", [1]), person(2, "Bo", [1])],
        template: [night(2, 1, 1)],
        minimums: new Map([["1|night", 1]]),
        unavailable: [{ employeeId: 1, date: "2026-12-08", startMin: 0, endMin: 1440 }],
      }),
    );
    expect(r.changes.filter((c) => c.date === "2026-12-08").map((c) => [c.kind, c.employee, c.replaces])).toEqual([
      ["remove", "Ann", undefined],
      ["swap", "Bo", "Ann"],
    ]);
  });

  it("respects approved time off and position classification", () => {
    const r = proposeChanges(
      base({
        people: [person(1, "Ann", [1]), person(2, "Bo", [2]), person(3, "Cy", [1])],
        template: [night(2, 1, 1)],
        minimums: new Map([["1|night", 1]]),
        timeOff: [{ employeeId: 1, start: "2026-12-07", end: "2026-12-09" }],
      }),
    );
    // Bo is a host, so only Cy can cover. Ann is off Mon-Wed.
    const names = r.shifts.filter((s) => s.date <= "2026-12-09").map((s) => s.employee);
    expect(new Set(names)).toEqual(new Set(["Cy"]));
  });

  it("fills a short minimum from the person with the fewest hours and never double-books a day", () => {
    const r = proposeChanges(
      base({
        people: [person(1, "Ann", [1]), person(2, "Bo", [1]), person(3, "Cy", [1])],
        template: [day(2, 1, 1), night(3, 1, 2), day(4, 1, 2)], // Ann works Tue day; Bo has 2 shifts this week; Cy none
        minimums: new Map([["1|night", 1]]),
      }),
    );
    const tue = r.changes.find((c) => c.date === "2026-12-08" && c.kind === "add");
    expect(tue?.employee).toBe("Cy"); // Ann already works Tuesday; Cy has fewer hours than Bo
  });

  it("flags an open minimum when nobody qualified is available", () => {
    const r = proposeChanges(base({ people: [person(1, "Ann", [2])], minimums: new Map([["1|night", 1]]) }));
    expect(r.flags.filter((f) => f.kind === "open_minimum")).toHaveLength(7);
    expect(r.changes).toHaveLength(0);
  });

  it("counts a mid toward both day and night minimums", () => {
    const mid: TemplateShift = { weekday: 2, shift: "mid", startMin: 840, endMin: 1320, positionId: 3, employeeId: 1 };
    const r = proposeChanges(base({ people: [person(1, "Ann", [3])], template: [mid], minimums: new Map([["3|day", 1], ["3|night", 1]]) }));
    expect(r.flags.some((f) => f.kind === "open_minimum" && f.date === "2026-12-08")).toBe(false);
    expect(r.changes.filter((c) => c.date === "2026-12-08")).toHaveLength(0);
  });

  it("trims extras over the labor cap but keeps minimums", () => {
    const r = proposeChanges(
      base({
        people: [person(1, "Ann", [1], 20), person(2, "Bo", [1], 30), person(3, "Cy", [1], 25)],
        template: [night(2, 1, 1), night(2, 1, 2), night(2, 1, 3)],
        minimums: new Map([["1|night", 1]]),
        // night is 5.0h: three servers cost $375, cap is 15% of $1,200 = $180, one server costs $100
        revenue: (d, a) => (d === "2026-12-08" && a === 1020 ? 1200 : 100000),
      }),
    );
    const removed = r.changes.filter((c) => c.kind === "remove" && c.date === "2026-12-08");
    expect(removed.map((c) => c.employee)).toEqual(["Bo", "Cy"]); // highest cost first, until under the cap
    expect(r.shifts.filter((s) => s.date === "2026-12-08").map((s) => s.employee)).toEqual(["Ann"]);
    expect(r.flags.some((f) => f.kind === "over_cap")).toBe(false);
  });

  it("schedules the minimums anyway and flags the shift when minimums alone exceed the cap", () => {
    const r = proposeChanges(
      base({
        people: [person(1, "Ann", [1], 20)],
        template: [night(2, 1, 1)],
        minimums: new Map([["1|night", 1]]),
        revenue: () => 100,
      }),
    );
    expect(r.shifts.filter((s) => s.date === "2026-12-08" && s.employee === "Ann")).toHaveLength(1);
    expect(r.flags.some((f) => f.kind === "over_cap" && f.date === "2026-12-08")).toBe(true);
  });

  it("skips the cap and flags when there is no forecast", () => {
    const r = proposeChanges(base({ people: [person(1, "Ann", [1], 99)], template: [night(2, 1, 1)], revenue: () => null }));
    expect(r.changes).toHaveLength(0);
    expect(r.flags.filter((f) => f.kind === "no_forecast")).toHaveLength(14);
  });

  it("does not add anyone past 40 hours or onto a 7th day", () => {
    const week = [1, 2, 3, 4, 5, 6].map((wd) => night(wd, 1, 1)); // Ann works Mon-Sat nights, 5h each
    const r = proposeChanges(
      base({ people: [person(1, "Ann", [1])], template: week, minimums: new Map([["1|night", 1]]), revenue: () => 100000 }),
    );
    // Sunday (weekday 0, date 12-13) night is empty; Ann would be a 7th day.
    expect(r.flags.some((f) => f.kind === "open_minimum" && f.date === "2026-12-13")).toBe(true);
    const long = proposeChanges(
      base({
        people: [person(1, "Ann", [1])],
        template: [1, 2, 3, 4, 5].map((wd) => ({ weekday: wd, shift: "day" as const, startMin: 600, endMin: 1140, positionId: 1, employeeId: 1 })), // 9h x 5 = 45h
        revenue: () => 100000,
      }),
    );
    expect(long.flags.some((f) => f.kind === "overtime")).toBe(true);
  });

  it("flags close then open on consecutive days", () => {
    const close: TemplateShift = { weekday: 5, shift: "night", startMin: 1020, endMin: 1470, positionId: 1, employeeId: 1 };
    const open = day(6, 1, 1);
    const r = proposeChanges(base({ people: [person(1, "Ann", [1])], template: [close, open] }));
    expect(r.flags.some((f) => f.kind === "close_then_open" && f.date === "2026-12-12")).toBe(true);
  });

  it("with template availability, does not add someone who has no template shift that weekday", () => {
    const r = proposeChanges(
      base({
        assumeTemplateAvailability: true,
        people: [person(1, "Ann", [1]), person(2, "Bo", [1])],
        template: [night(3, 1, 1)], // Ann works Wednesday only; Bo is not in the template at all
        minimums: new Map([["1|night", 1]]),
      }),
    );
    expect(r.changes.filter((c) => c.kind === "add")).toHaveLength(0);
    expect(r.flags.some((f) => f.kind === "open_minimum" && f.date === "2026-12-08")).toBe(true); // Tuesday stays open
    expect(r.flags.some((f) => f.kind === "open_minimum" && f.date === "2026-12-09")).toBe(false);
  });
});
