import "../../register-aliases";
import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import {
  chargesPerMonth,
  describeSchedule,
  getChargesBetween,
  getNextCharge,
  isValidSchedule,
  parseDayMonth,
  parseDayOfMonth,
} from "./recurring-schedule";

describe("getNextCharge", () => {
  it("records a monthly payment at 09:00 local time on its day", () => {
    const next = getNextCharge(
      { frequency: "monthly", day: 5 },
      new Date("2026-12-03T12:00:00Z"),
      "Europe/Berlin",
    );
    assert.equal(next.dueDate, "2026-12-05");
    assert.equal(next.runAt.toISOString(), "2026-12-05T08:00:00.000Z");
  });

  it("uses today when it is the due day and 09:00 hasn't passed", () => {
    const next = getNextCharge(
      { frequency: "monthly", day: 3 },
      new Date("2026-12-03T05:00:00Z"),
      "UTC",
    );
    assert.equal(next.dueDate, "2026-12-03");
  });

  it("moves to next month once today's time has passed", () => {
    const next = getNextCharge(
      { frequency: "monthly", day: 3 },
      new Date("2026-12-03T09:00:00Z"),
      "UTC",
    );
    assert.equal(next.dueDate, "2027-01-03");
  });

  it("records the 31st on the last day of shorter months", () => {
    const schedule = { frequency: "monthly" as const, day: 31 };
    const charges = getChargesBetween(
      schedule,
      new Date("2027-01-01T00:00:00Z"),
      new Date("2027-05-01T00:00:00Z"),
      "UTC",
    ).map((charge) => charge.dueDate);
    assert.deepEqual(charges, [
      "2027-01-31",
      "2027-02-28",
      "2027-03-31",
      "2027-04-30",
    ]);
  });

  it("handles leap years for 29 February", () => {
    const schedule = { frequency: "yearly" as const, day: 29, month: 2 };
    assert.equal(
      getNextCharge(schedule, new Date("2027-01-01T00:00:00Z"), "UTC").dueDate,
      "2027-02-28",
    );
    assert.equal(
      getNextCharge(schedule, new Date("2027-03-01T00:00:00Z"), "UTC").dueDate,
      "2028-02-29",
    );
  });

  it("finds the next weekday (ISO, Monday = 1)", () => {
    // 3 Dec 2026 is a Thursday.
    const next = getNextCharge(
      { frequency: "weekly", day: 1 },
      new Date("2026-12-03T12:00:00Z"),
      "UTC",
    );
    assert.equal(next.dueDate, "2026-12-07");
  });

  it("uses the local date, not the UTC one", () => {
    // 23:30 UTC on 3 Dec is already 4 Dec in Tokyo.
    const next = getNextCharge(
      { frequency: "monthly", day: 4 },
      new Date("2026-12-03T23:30:00Z"),
      "Asia/Tokyo",
    );
    assert.equal(next.dueDate, "2026-12-04");
    assert.equal(next.runAt.toISOString(), "2026-12-04T00:00:00.000Z");
  });

  it("never returns the same charge twice when chained", () => {
    const schedule = { frequency: "weekly" as const, day: 5 };
    const first = getNextCharge(schedule, new Date("2026-12-01T00:00:00Z"), "UTC");
    const second = getNextCharge(schedule, first.runAt, "UTC");
    assert.equal(first.dueDate, "2026-12-04");
    assert.equal(second.dueDate, "2026-12-11");
  });
});

describe("schedule helpers", () => {
  it("validates schedules", () => {
    assert.equal(isValidSchedule({ frequency: "monthly", day: 31 }), true);
    assert.equal(isValidSchedule({ frequency: "monthly", day: 0 }), false);
    assert.equal(isValidSchedule({ frequency: "weekly", day: 8 }), false);
    assert.equal(
      isValidSchedule({ frequency: "yearly", day: 31, month: 4 }),
      false,
    );
    assert.equal(
      isValidSchedule({ frequency: "yearly", day: 29, month: 2 }),
      true,
    );
  });

  it("parses day of month and day.month input", () => {
    assert.equal(parseDayOfMonth("15"), 15);
    assert.equal(parseDayOfMonth("32"), null);
    assert.equal(parseDayOfMonth("abc"), null);
    assert.deepEqual(parseDayMonth("15.03"), {
      frequency: "yearly",
      day: 15,
      month: 3,
    });
    assert.deepEqual(parseDayMonth("1/12")?.month, 12);
    assert.equal(parseDayMonth("31.02"), null);
  });

  it("averages charges per month", () => {
    assert.equal(chargesPerMonth({ frequency: "monthly", day: 1 }), 1);
    assert.equal(chargesPerMonth({ frequency: "yearly", day: 1, month: 1 }), 1 / 12);
    assert.ok(
      Math.abs(chargesPerMonth({ frequency: "weekly", day: 1 }) - 4.333) < 0.01,
    );
  });

  it("describes schedules", () => {
    assert.equal(
      describeSchedule({ frequency: "monthly", day: 1 }),
      "monthly on the 1st",
    );
    assert.equal(describeSchedule({ frequency: "weekly", day: 7 }), "every Sunday");
    assert.equal(
      describeSchedule({ frequency: "yearly", day: 15, month: 3 }),
      "yearly on 15 March",
    );
  });
});
