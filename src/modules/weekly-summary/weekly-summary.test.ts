import "../../register-aliases";
import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import {
  buildMonthForecast,
  buildWeeklySummary,
  formatWeeklySummary,
  getWeeklySummaryRanges,
  isWeeklySummaryEmpty,
  IWeeklyExpense,
  IWeeklySummaryInput,
} from "./weekly-summary";
import { getNextReminderRunAt } from "@/helpers/reminderSchedule.helper";

const TZ = "Europe/Berlin";
// Sunday, 6 Dec 2026, 20:00 in Berlin (UTC+1).
const SUNDAY_EVENING = new Date("2026-12-06T19:00:00Z");

const expense = (
  id: number,
  iso: string,
  category: string,
  amount: number,
): IWeeklyExpense => ({ id, created_date: new Date(iso), category, amount });

const EXPENSES = [
  expense(1, "2026-11-24T10:00:00Z", "Cafe", 10_000),
  expense(2, "2026-11-28T10:00:00Z", "Products", 10_000),
  expense(3, "2026-12-01T09:00:00Z", "Home", 80_000), // rent, recurring
  expense(4, "2026-12-02T10:00:00Z", "Cafe", 12_000),
  expense(5, "2026-12-05T10:00:00Z", "Products", 6_000),
  expense(6, "2026-12-06T18:00:00Z", "Transport", 2_000),
];

const baseInput = (
  overrides: Partial<IWeeklySummaryInput> = {},
): IWeeklySummaryInput => ({
  now: SUNDAY_EVENING,
  timezone: TZ,
  expenses: EXPENSES,
  monthIncome: 300_000,
  recurringTransactionIds: new Set([3]),
  upcomingFixedExpenses: 5_000,
  firstRecordAt: new Date("2026-11-01T10:00:00Z"),
  savingsGoal: 100_000,
  budgets: [
    { category: "Cafe", limit: 15_000 },
    { category: "Products", limit: 50_000 },
  ],
  ...overrides,
});

describe("getWeeklySummaryRanges", () => {
  it("uses Monday-to-Sunday weeks and the month in the user's timezone", () => {
    const ranges = getWeeklySummaryRanges(SUNDAY_EVENING, TZ);

    assert.equal(ranges.weekStart.toISOString(), "2026-11-29T23:00:00.000Z");
    assert.equal(
      ranges.lastWeekStart.toISOString(),
      "2026-11-22T23:00:00.000Z",
    );
    assert.equal(ranges.monthStart.toISOString(), "2026-11-30T23:00:00.000Z");
    // 14 days including today: 23 Nov .. 6 Dec.
    assert.equal(ranges.paceStart.toISOString(), "2026-11-22T23:00:00.000Z");
    assert.equal(ranges.loadFrom.toISOString(), "2026-11-22T23:00:00.000Z");
  });
});

describe("buildWeeklySummary", () => {
  it("compares weeks, picks top categories and budgets near the limit", () => {
    const summary = buildWeeklySummary(baseInput());

    assert.equal(summary.thisWeek, 100_000);
    assert.equal(summary.thisWeekCount, 4);
    assert.equal(summary.lastWeek, 20_000);
    assert.deepEqual(summary.topCategories, [
      { category: "Home", total: 80_000 },
      { category: "Cafe", total: 12_000 },
      { category: "Products", total: 6_000 },
    ]);
    assert.deepEqual(summary.budgetsNearLimit, [
      { category: "Cafe", limit: 15_000, spent: 12_000 },
    ]);
  });

  it("forecasts the month from the pace without recurring payments", () => {
    const { forecast } = buildWeeklySummary(baseInput());

    // (10k + 10k + 12k + 6k + 2k) / 14 days; the 80k rent is left out.
    assert.equal(forecast.dailyPace, 2_857);
    assert.equal(forecast.remainingDays, 25);
    assert.equal(forecast.monthExpenses, 100_000);
    assert.equal(forecast.projectedExpenses, 100_000 + 2_857 * 25 + 5_000);
    assert.equal(forecast.projectedSavings, 123_575);
    assert.equal(forecast.goalReached, true);
    assert.equal(forecast.dailyAllowance, null);
  });

  it("averages the pace over fewer days for a new user", () => {
    const { forecast } = buildWeeklySummary(
      baseInput({
        expenses: EXPENSES.slice(3),
        firstRecordAt: new Date("2026-12-02T10:00:00Z"),
      }),
    );

    // 2 Dec .. 6 Dec is 5 days.
    assert.equal(forecast.dailyPace, (12_000 + 6_000 + 2_000) / 5);
  });

  it("is empty for a user with no activity", () => {
    const summary = buildWeeklySummary(
      baseInput({ expenses: [], monthIncome: 0 }),
    );
    assert.equal(isWeeklySummaryEmpty(summary), true);
    assert.equal(isWeeklySummaryEmpty(buildWeeklySummary(baseInput())), false);
  });
});

describe("buildMonthForecast", () => {
  const forecastFor = (goal: number | null, remainingDays = 25) =>
    buildMonthForecast({
      monthIncome: 300_000,
      monthExpenses: 100_000,
      dailyPace: 2_857,
      remainingDays,
      upcomingFixedExpenses: 5_000,
      goal,
      monthEnd: new Date(2026, 11, 31),
    });

  it("gives a daily allowance when the goal is missed at this pace", () => {
    const forecast = forecastFor(150_000);

    assert.equal(forecast.goalReached, false);
    // (300k - 100k - 5k - 150k) / 25
    assert.equal(forecast.dailyAllowance, 1_800);
  });

  it("says when the goal is out of reach", () => {
    const forecast = forecastFor(250_000);

    assert.equal(forecast.goalReached, false);
    assert.equal(forecast.dailyAllowance, 0);
    assert.equal(forecast.bestCaseSavings, 195_000);
  });

  it("has no allowance without a goal or on the last day", () => {
    assert.equal(forecastFor(null).goalReached, null);
    assert.equal(forecastFor(null).dailyAllowance, null);
    assert.equal(forecastFor(250_000, 0).dailyAllowance, null);
  });
});

describe("formatWeeklySummary", () => {
  it("shows spending, comparison, top categories, budgets and the goal", () => {
    const text = formatWeeklySummary(buildWeeklySummary(baseInput()), "EUR");

    assert.match(text, /Weekly summary, 30 Nov – 6 Dec/);
    assert.match(text, /Spent this week: 1000\.00 EUR \(4 transactions\)/);
    assert.match(text, /400% more than last week \(200\.00 EUR\)/);
    assert.match(text, /1\. #Home: 800\.00 EUR \(80%\)/);
    assert.match(text, /3\. #Products: 60\.00 EUR \(6%\)/);
    assert.match(
      text,
      /Budgets close to the limit:\n#Cafe: 120\.00 EUR \/ 150\.00 EUR \(80%\)/,
    );
    assert.match(text, /Spending pace: 28\.57 EUR a day/);
    assert.match(text, /Recurring payments still due: 50\.00 EUR/);
    assert.match(text, /Expected savings by 31 Dec: 1235\.75 EUR/);
    assert.match(text, /On track for your 1000\.00 EUR savings goal/);
  });

  it("tells how much to spend a day when the goal is at risk", () => {
    const text = formatWeeklySummary(
      buildWeeklySummary(baseInput({ savingsGoal: 150_000, budgets: [] })),
      "EUR",
    );

    assert.match(text, /miss your 1500\.00 EUR goal by 264\.25 EUR/);
    assert.match(
      text,
      /spend up to 18\.00 EUR a day for the remaining 25 days/,
    );
    assert.doesNotMatch(text, /Budgets close to the limit/);
  });

  it("says the goal is out of reach and suggests setting one when missing", () => {
    const outOfReach = formatWeeklySummary(
      buildWeeklySummary(baseInput({ savingsGoal: 250_000 })),
      "EUR",
    );
    assert.match(outOfReach, /out of reach this month.*1950\.00 EUR/);

    const noGoal = formatWeeklySummary(
      buildWeeklySummary(baseInput({ savingsGoal: null })),
      "EUR",
    );
    assert.match(noGoal, /\/savings_goal/);
  });

  it("handles a week less spent than the previous one", () => {
    const text = formatWeeklySummary(
      buildWeeklySummary(
        baseInput({
          expenses: [
            expense(1, "2026-11-24T10:00:00Z", "Cafe", 10_000),
            expense(2, "2026-12-02T10:00:00Z", "Cafe", 7_500),
          ],
        }),
      ),
      "EUR",
    );

    assert.match(text, /25% less than last week \(100\.00 EUR\)/);
    assert.match(text, /\(1 transaction\)/);
  });
});

describe("end_of_week schedule", () => {
  const next = (iso: string) =>
    getNextReminderRunAt({
      scheduleType: "end_of_week",
      baseDate: new Date(iso),
      timezone: TZ,
    }).toISOString();

  it("runs on Sunday at 20:00 local time", () => {
    assert.equal(next("2026-12-02T10:00:00Z"), "2026-12-06T19:00:00.000Z");
    assert.equal(next("2026-12-06T18:59:00Z"), "2026-12-06T19:00:00.000Z");
    assert.equal(next("2026-12-06T19:00:00Z"), "2026-12-13T19:00:00.000Z");
    assert.equal(next("2026-12-06T22:30:00Z"), "2026-12-13T19:00:00.000Z");
  });

  it("follows the user's timezone", () => {
    assert.equal(
      getNextReminderRunAt({
        scheduleType: "end_of_week",
        baseDate: new Date("2026-12-02T10:00:00Z"),
        timezone: "Asia/Tokyo",
      }).toISOString(),
      "2026-12-06T11:00:00.000Z",
    );
  });
});
