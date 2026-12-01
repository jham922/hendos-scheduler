import { describe, expect, it } from "vitest";
import { matchSlingNames, parseToastEmployees } from "./toast-employees";
import { parseToastSales } from "./toast-sales";
import { parseSlingGrid } from "./sling-grid";

describe("parseToastSales", () => {
  const csv = "Time,Net Sales,Orders,Guests\n12:00 AM,130,9,10,\n10:00 AM,32,1,1,\n12:00 PM,1888.55,24,52,\n11:00 PM,577,21,23,\n";
  it("rolls after-midnight hours into the business day", () => {
    const { rows, rejected } = parseToastSales(csv, "2026-11-21");
    expect(rejected).toEqual([]);
    expect(rows.map((r) => [r.hour, r.net_sales])).toEqual([
      [24, 130],
      [10, 32],
      [12, 1888.55],
      [23, 577],
    ]);
  });
  it("reads the Hour of day sheet (24h integers, lowercase 'Net sales')", () => {
    const sheet = "Hour of day,Net sales,Total orders,Total guests\n16,1146.25,16,33\n21,335.40,6,16\n15,253.00,4,8\n0,130,9,10\n";
    const { rows, rejected } = parseToastSales(sheet, "2026-11-28");
    expect(rejected).toEqual([]);
    expect(rows.map((r) => [r.hour, r.net_sales])).toEqual([
      [16, 1146.25],
      [21, 335.4],
      [15, 253],
      [24, 130],
    ]);
  });
  it("rejects an Hour of day outside 0-23 or unreadable sales, and reads a blank as $0", () => {
    const { rows, rejected } = parseToastSales("Hour of day,Net sales\n24,10\nx,5\n9,\n10,abc\n", "2026-11-28");
    expect(rows).toEqual([{ business_date: "2026-11-28", hour: 9, net_sales: 0 }]);
    expect(rejected).toHaveLength(3);
  });
  it("rejects rows when there is no business date", () => {
    expect(parseToastSales(csv).rejected).toHaveLength(4);
  });
});

describe("parseToastEmployees", () => {
  const csv = [
    "Location,GUID,Last Name,First Name,Email,Phone Number,Employee ID,Job GUIDs,Job Descriptions,Wages",
    'L,g1,Alanis,Summer,a@x.com,555,\'\',j1,Bartender,16.90',
    'L,g2,Armenta,Izael,b@x.com,,\'\',j2; j3,"Barback; Busser","16.90; 16.90"',
    'L,g3,Boss,Pat,c@x.com,,\'\',j4; j5,"General Manager; Shift Manager / Assistant Manager","25.00; 25.00"',
    "L,g4,Dish,Dan,d@x.com,,'',j6,Dish,17.00",
    "L,g5,Rep,Rita,e@x.com,,'',j7,Reporting,0.00",
  ].join("\n");

  it("maps positions and wages, flags managers, ignores contact data", () => {
    const { rows } = parseToastEmployees(csv);
    expect(rows[0].positions).toEqual([{ position: "Bartender", hourly_rate: 16.9 }]);
    expect(rows[1].positions.map((p) => p.position)).toEqual(["Bar back", "Busser"]);
    expect(rows[2].is_manager).toBe(true);
    expect(rows[3].positions[0].position).toBe("Dishwasher");
    expect(rows[4].ignored_jobs).toEqual(["Reporting"]);
    expect(JSON.stringify(rows)).not.toMatch(/@x\.com|555/);
  });

  it("matches Sling names, including shortened first names", () => {
    const { rows } = parseToastEmployees(csv);
    const { matched, unmatched } = matchSlingNames(["Summer Alanis", "Iza Armenta", "Nobody Here"], rows);
    expect(matched.get("Summer Alanis")).toBe("g1");
    expect(matched.get("Iza Armenta")).toBe("g2");
    expect(unmatched).toEqual(["Nobody Here"]);
  });
});

describe("parseSlingGrid", () => {
  const csv = [
    ",2027-01-18,2027-01-19",
    "Unassigned shifts",
    ',"4:00 PM - 10:00 PM • 6h\nBartender • Hendos\n \n",',
    "Bartender",
    'Alison Diaz,"10:00 AM - 5:30 PM • 7h 30min\nUnavailable\n \n\n4:00 PM - 10:00 PM • 6h\nBartender • Hendos\n ","5:00 PM - 1:00 AM • 8h\nBartender • Hendos\n*WELL*"',
    'Summer Alanis,"10:00 AM - 5:00 PM • 7h\nUnavailable • Pending","All day\nTime off"',
    "Busser",
    'Summer Alanis,"10:00 AM - 5:00 PM • 7h\nUnavailable • Pending","All day\nTime off"',
  ].join("\n");

  const g = parseSlingGrid(csv);

  it("reads shifts with day/night, overnight ends and notes", () => {
    const alison = g.shifts.filter((s) => s.employee === "Alison Diaz");
    expect(alison).toHaveLength(2);
    expect(alison[0]).toMatchObject({ date: "2027-01-18", start_min: 960, end_min: 1320, shift: "night" });
    expect(alison[1]).toMatchObject({ end_min: 1500, note: "*WELL*" });
    expect(g.shifts.find((s) => s.employee === null)?.position).toBe("Bartender");
  });

  it("separates unavailability, pending requests and time off, without duplicates", () => {
    const alison = g.unavailable.filter((u) => u.employee === "Alison Diaz");
    expect(alison).toEqual([
      { employee: "Alison Diaz", date: "2027-01-18", start_min: 600, end_min: 1050, kind: "unavailable", pending: false },
    ]);
    const summer = g.unavailable.filter((u) => u.employee === "Summer Alanis");
    expect(summer).toHaveLength(2); // pending + time off, not repeated per position section
    expect(summer.find((u) => u.pending)).toBeDefined();
    expect(summer.find((u) => u.kind === "time_off")).toMatchObject({ start_min: 0, end_min: 1440 });
  });

  it("records which position sections each employee appears under", () => {
    expect([...g.classifications.get("Summer Alanis")!].sort()).toEqual(["Bartender", "Busser"]);
  });
});
