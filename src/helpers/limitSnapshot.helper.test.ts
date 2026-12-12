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

describe("getLimitSnapshot with today's spending", () => {
  const base = {
    monthlyIncome: 400_000,
    monthlySavingsGoal: 100_000,
    daysInMonth: 30,
    currentDayOfMonth: 1,
  };

  it("keeps the daily limit fixed while spending through the day", () => {
    const morning = getLimitSnapshot({ ...base, monthlyExpenses: 0, expensesToday: 0 });
    const evening = getLimitSnapshot({
      ...base,
      monthlyExpenses: 10_000,
      expensesToday: 10_000,
    });

    assert.equal(morning.autoDailyLimit, 10_000);
    assert.equal(evening.autoDailyLimit, 10_000);
    // The month figures still include today.
    assert.equal(evening.remainingExpenseBudget, 290_000);
  });

  it("still counts spending from earlier days", () => {
    const snapshot = getLimitSnapshot({
      ...base,
      currentDayOfMonth: 11,
      monthlyExpenses: 120_000,
      expensesToday: 20_000,
    });

    assert.equal(snapshot.autoDailyLimit, Math.floor(200_000 / 20));
  });
});
