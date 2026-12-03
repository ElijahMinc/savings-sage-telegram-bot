import "../../register-aliases";
import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import {
  formatMonthSummary,
  formatSignedAmount,
  parseMonthKey,
  toMonthKey,
} from "./month-summary.formatter";

const NOVEMBER = new Date(2026, 10, 1);
const DECEMBER = new Date(2026, 11, 3);

describe("month keys", () => {
  it("round-trips yyyy-MM", () => {
    const parsed = parseMonthKey("2026-11");
    assert.ok(parsed);
    assert.equal(toMonthKey(parsed), "2026-11");
  });

  it("rejects invalid keys", () => {
    assert.equal(parseMonthKey("2026-13"), null);
    assert.equal(parseMonthKey("nope"), null);
  });
});

describe("formatSignedAmount", () => {
  it("adds a plus sign to positive amounts only", () => {
    assert.equal(formatSignedAmount(12_345), "+123.45");
    assert.equal(formatSignedAmount(-500), "-5.00");
    assert.equal(formatSignedAmount(0), "0.00");
  });
});

describe("formatMonthSummary", () => {
  it("shows totals, goal status, top categories and carry-over", () => {
    const text = formatMonthSummary(
      {
        month: NOVEMBER,
        income: 200_000,
        expenses: 150_000,
        net: 50_000,
        transactionCount: 12,
        topCategories: [
          { category: "Products", total: 90_000 },
          { category: "Cafe", total: 30_000 },
        ],
      },
      {
        title: "November 2026 summary",
        savingsGoal: 40_000,
        carriedOverTo: DECEMBER,
        totalSavings: 120_000,
      },
    );

    assert.match(text, /November 2026 summary/);
    assert.match(text, /Income: 2000\.00 EUR/);
    assert.match(text, /Expenses: 1500\.00 EUR/);
    assert.match(text, /Result: \+500\.00 EUR/);
    assert.match(text, /achieved/);
    assert.match(text, /1\. Products: 900\.00 EUR \(60%\)/);
    assert.match(text, /Carried over to December: \+500\.00 EUR/);
    assert.match(text, /Total savings: 1200\.00 EUR/);
  });

  it("reports how far the goal was missed", () => {
    const text = formatMonthSummary(
      {
        month: NOVEMBER,
        income: 100_000,
        expenses: 90_000,
        net: 10_000,
        transactionCount: 3,
        topCategories: [],
      },
      { title: "November 2026", savingsGoal: 30_000 },
    );

    assert.match(text, /missed by 200\.00 EUR/);
  });

  it("handles an empty month", () => {
    const text = formatMonthSummary(
      {
        month: NOVEMBER,
        income: 0,
        expenses: 0,
        net: 0,
        transactionCount: 0,
        topCategories: [],
      },
      { title: "November 2026" },
    );

    assert.match(text, /No transactions this month/);
  });
});
