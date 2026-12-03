import assert from "node:assert/strict";
import { test } from "node:test";
import { deliveryCoverage, normalizeShifts, coverage } from "./model.js";

const rows = normalizeShifts([
  {
    date: "2026-11-30",
    name: "A",
    assignment: "OB Night Cover",
    s: "17:00",
    e: "07:00",
  },
  { date: "2026-12-01", name: "B", assignment: "FMIS", s: "07:30", e: "17:00" },
  {
    date: "2026-12-01",
    name: "Resident",
    assignment: "OB1-N",
    s: "18:00",
    e: "06:00",
  },
  {
    date: "2026-12-01",
    name: "C",
    assignment: "OB Night Cover",
    s: "17:00",
    e: "07:00",
  },
]);
for (const [time, expected] of [
  ["00:00", "A"],
  ["11:59", "A"],
  ["12:00", "B"],
  ["16:59", "B"],
  ["17:00", "C"],
  ["23:59", "C"],
]) {
  test("Hospital delivery at " + time, () => {
    assert.deepEqual(
      deliveryCoverage({
        rows,
        day: "2026-12-01",
        time,
        activity: "Cardiology",
      }).map((r) => r.name),
      [expected],
    );
  });
}
test("resident night shift never substitutes for missing night faculty", () => {
  assert.deepEqual(
    deliveryCoverage({
      rows: rows.filter((r) => r.name === "Resident"),
      day: "2026-12-01",
      time: "19:00",
    }),
    [],
  );
});
test("manual night coverage extends to the next morning only", () => {
  const args = {
    rows,
    nightRoster: { "2026-11-30": "Replacement" },
    day: "2026-12-01",
  };
  assert.equal(
    deliveryCoverage({ ...args, time: "09:30" })[0].name,
    "Replacement",
  );
  assert.equal(deliveryCoverage({ ...args, time: "18:00" })[0].name, "C");
});
test("overlapping named attending shifts require a choice", () => {
  const duplicate = { ...rows[1], name: "D" };
  assert.equal(
    deliveryCoverage({
      rows: [...rows, duplicate],
      day: "2026-12-01",
      time: "14:00",
    }).length,
    2,
  );
});
test("a non-delivery follows its own rotation", () => {
  assert.deepEqual(
    coverage({
      rows,
      day: "2026-12-01",
      time: "14:00",
      activity: "FMIS I",
    }).map((r) => r.name),
    ["B"],
  );
});

test("Amion's OB HOSP shift is the OB night cover, including the next morning", () => {
  const hosp = normalizeShifts([
    { date: "2026-12-01", name: "Night Doc", assignment: "OB HOSP", s: "17:30", e: "12:00" },
    { date: "2026-12-01", name: "Resident", assignment: "OB1-N", s: "18:00", e: "06:00" },
  ]);
  for (const [day, time] of [["2026-12-01", "17:10"], ["2026-12-01", "23:00"], ["2026-12-02", "09:00"]])
    assert.deepEqual(
      deliveryCoverage({ rows: hosp, day, time }).map((r) => r.name),
      ["Night Doc"],
    );
});

test("greeting names and niceties", async () => {
  const { surname, partOfDay, nicety } = await import("./model.js");
  assert.equal(surname("GARCIA"), "Garcia");
  assert.equal(surname("JOHNSON, K"), "Johnson");
  assert.equal(surname("SMITH-JONES"), "Smith-Jones");
  assert.deepEqual(["06:00", "12:00", "17:00"].map(partOfDay), ["morning", "afternoon", "evening"]);
  const seen = new Set();
  for (let i = 0; i < 200; i++) {
    const s = nicety({ desc: "Light rain", tempF: "58" });
    assert.match(s, /^\S.*[.!]$/);
    assert.ok(!/undefined|NaN/.test(s));
    seen.add(s);
  }
  assert.ok(seen.size > 100);
  assert.match(nicety({ desc: "Light rain", tempF: "58" }, () => 0.99), /light rain and 58°F in Tulsa/);
});
