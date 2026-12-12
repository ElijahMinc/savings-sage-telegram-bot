import "../../register-aliases";
import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { computeExpenseLimitResult } from "@/modules/transaction/expense-limit.service";
import { formatDailyLimitStatus } from "./daily-limit.format";

const JUNE_1 = new Date(2026, 5, 1, 12, 0, 0);
const base = {
  monthlyIncome: 400_000,
  monthlySavingsGoal: 100_000,
  now: JUNE_1,
};

describe("formatDailyLimitStatus", () => {
  it("shows spent, limit and what is left when under the limit", () => {
    const result = computeExpenseLimitResult({
      ...base,
      totalExpensesToday: 3_140,
      monthlyExpenses: 3_140,
    });

    assert.equal(
      formatDailyLimitStatus(result, "EUR"),
      "Today: 31.40 / 100.00 EUR\nLeft for today: 68.60 EUR\nAvailable this month: 2968.60 EUR",
    );
  });

  it("warns with the overspend when the limit is exceeded", () => {
    const result = computeExpenseLimitResult({
      ...base,
      totalExpensesToday: 11_140,
      monthlyExpenses: 11_140,
    });
    const text = formatDailyLimitStatus(result, "EUR");

    assert.match(text, /^Today: 111\.40 \/ 100\.00 EUR\n/);
    assert.match(text, /Over today's limit by 11\.40 EUR/);
  });

  it("is not exceeded when spending exactly the limit", () => {
    const result = computeExpenseLimitResult({
      ...base,
      totalExpensesToday: 10_000,
      monthlyExpenses: 10_000,
    });

    assert.equal(result.isLimitExceeded, false);
    assert.match(formatDailyLimitStatus(result, "EUR"), /Left for today: 0\.00 EUR/);
  });

  it("asks for a savings goal when there is no limit", () => {
    const result = computeExpenseLimitResult({
      ...base,
      monthlySavingsGoal: undefined,
      totalExpensesToday: 500,
      monthlyExpenses: 500,
    });

    assert.match(formatDailyLimitStatus(result, "EUR"), /^Today: 5\.00 EUR\nSet \/savings_goal/);
  });
});
