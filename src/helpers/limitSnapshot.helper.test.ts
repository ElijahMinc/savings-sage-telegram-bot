import "../register-aliases";
import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { getLimitSnapshot } from "./limitSnapshot.helper";

describe("getLimitSnapshot with recurring payments", () => {
  const base = {
    monthlyIncome: 300_000,
    monthlyExpenses: 50_000,
    monthlySavingsGoal: 50_000,
    daysInMonth: 31,
    currentDayOfMonth: 22,
  };

  it("sets aside recurring payments still due this month", () => {
    const without = getLimitSnapshot(base);
    const withRent = getLimitSnapshot({ ...base, upcomingFixedExpenses: 100_000 });

    assert.equal(without.remainingExpenseBudget, 200_000);
    assert.equal(withRent.remainingExpenseBudget, 100_000);
    assert.equal(withRent.autoDailyLimit, Math.floor(100_000 / 10));
    assert.equal(withRent.upcomingFixedExpenses, 100_000);
  });

  it("treats a missing value as nothing due", () => {
    assert.equal(getLimitSnapshot(base).upcomingFixedExpenses, 0);
  });
});
