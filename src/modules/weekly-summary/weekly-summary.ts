import * as emoji from "node-emoji";
import {
  addDays,
  differenceInCalendarDays,
  endOfMonth,
  format,
  getDate,
  getDaysInMonth,
  startOfDay,
  startOfMonth,
  startOfWeek,
  subDays,
} from "date-fns";
import { fromZonedTime, toZonedTime } from "date-fns-tz";
import { COMMAND_NAMES } from "@/constants";
import { formatMoney } from "@/modules/currency/money";
import {
  BUDGET_WARNING_PERCENT,
  buildBudgetStatusLine,
  getBudgetAlertLevel,
  ICategoryBudget,
  sumCategorySpent,
} from "@/modules/category-budget/category-budget";

/** Days of spending the "current pace" is measured over. */
export const PACE_WINDOW_DAYS = 14;
const TOP_CATEGORIES_LIMIT = 3;

export interface IWeeklyExpense {
  id: number;
  /** Minor units in the main currency. */
  amount: number;
  category: string;
  created_date: Date;
}

export interface IWeeklySummaryRanges {
  /** Monday 00:00 of the current week (local time). */
  weekStart: Date;
  /** Monday 00:00 of the previous week. */
  lastWeekStart: Date;
  monthStart: Date;
  monthEnd: Date;
  /** First day of the pace window, 00:00 local time. */
  paceStart: Date;
  /** Earliest moment any part of the summary needs records from. */
  loadFrom: Date;
}

/** Week, month and pace boundaries in the user's timezone, as instants. */
export const getWeeklySummaryRanges = (
  now: Date,
  timezone: string,
): IWeeklySummaryRanges => {
  const local = toZonedTime(now, timezone);
  const toInstant = (date: Date) => fromZonedTime(date, timezone);

  const localWeekStart = startOfWeek(local, { weekStartsOn: 1 });
  const weekStart = toInstant(localWeekStart);
  const lastWeekStart = toInstant(subDays(localWeekStart, 7));
  const monthStart = toInstant(startOfMonth(local));
  const monthEnd = toInstant(endOfMonth(local));
  const paceStart = toInstant(subDays(startOfDay(local), PACE_WINDOW_DAYS - 1));

  return {
    weekStart,
    lastWeekStart,
    monthStart,
    monthEnd,
    paceStart,
    loadFrom: new Date(
      Math.min(
        lastWeekStart.getTime(),
        monthStart.getTime(),
        paceStart.getTime(),
      ),
    ),
  };
};

export interface IWeeklySummaryInput {
  now: Date;
  timezone: string;
  /** Expenses from `ranges.loadFrom` up to `now`. */
  expenses: IWeeklyExpense[];
  /** Income recorded this month so far. */
  monthIncome: number;
  /** Ids of expenses recorded by recurring payments (kept out of the pace). */
  recurringTransactionIds: ReadonlySet<number>;
  /** Recurring payments still due before the month ends. */
  upcomingFixedExpenses: number;
  /** Date of the user's first record, to measure the pace of new users fairly. */
  firstRecordAt: Date | null;
  savingsGoal: number | null;
  budgets: ICategoryBudget[];
}

export interface IMonthForecast {
  monthIncome: number;
  monthExpenses: number;
  /** Average everyday spending per day (recurring payments left out). */
  dailyPace: number;
  /** Days left in the month after today. */
  remainingDays: number;
  upcomingFixedExpenses: number;
  projectedExpenses: number;
  projectedSavings: number;
  monthEnd: Date;
  goal: number | null;
  /** null when no goal is set. */
  goalReached: boolean | null;
  /**
   * How much can be spent per day for the rest of the month to still reach
   * the goal. null when there is no goal, it is already on track, or no
   * days are left; 0 when the goal is out of reach.
   */
  dailyAllowance: number | null;
  /** Savings with no more everyday spending this month. */
  bestCaseSavings: number;
}

export interface IWeeklySummary {
  weekStart: Date;
  /** Sunday of the current week (local calendar date). */
  weekEndLocal: Date;
  weekStartLocal: Date;
  thisWeek: number;
  thisWeekCount: number;
  lastWeek: number;
  topCategories: { category: string; total: number }[];
  budgetsNearLimit: { category: string; spent: number; limit: number }[];
  forecast: IMonthForecast;
}

const sum = (items: { amount: number }[]) =>
  items.reduce((total, item) => total + item.amount, 0);

const inRange = (item: IWeeklyExpense, start: Date, end: Date) => {
  const time = new Date(item.created_date).getTime();
  return time >= start.getTime() && time < end.getTime();
};

const totalsByCategory = (items: IWeeklyExpense[]) => {
  const totals = new Map<string, number>();

  for (const item of items) {
    totals.set(item.category, (totals.get(item.category) ?? 0) + item.amount);
  }

  return [...totals.entries()]
    .map(([category, total]) => ({ category, total }))
    .sort((a, b) => b.total - a.total);
};

/** Days the pace is averaged over: the window, or fewer for a new user. */
const getPaceDays = (input: IWeeklySummaryInput, paceStart: Date) => {
  if (!input.firstRecordAt || input.firstRecordAt <= paceStart) {
    return PACE_WINDOW_DAYS;
  }

  const days =
    differenceInCalendarDays(
      toZonedTime(input.now, input.timezone),
      toZonedTime(input.firstRecordAt, input.timezone),
    ) + 1;

  return Math.min(Math.max(days, 1), PACE_WINDOW_DAYS);
};

export const buildMonthForecast = (input: {
  monthIncome: number;
  monthExpenses: number;
  dailyPace: number;
  remainingDays: number;
  upcomingFixedExpenses: number;
  goal: number | null;
  monthEnd: Date;
}): IMonthForecast => {
  const upcomingFixedExpenses = Math.max(input.upcomingFixedExpenses, 0);
  const remainingDays = Math.max(input.remainingDays, 0);
  const projectedExpenses =
    input.monthExpenses +
    input.dailyPace * remainingDays +
    upcomingFixedExpenses;
  const projectedSavings = input.monthIncome - projectedExpenses;
  const bestCaseSavings =
    input.monthIncome - input.monthExpenses - upcomingFixedExpenses;

  const goal = input.goal != null && input.goal > 0 ? input.goal : null;
  const goalReached = goal == null ? null : projectedSavings >= goal;

  let dailyAllowance: number | null = null;

  if (goal != null && !goalReached && remainingDays > 0) {
    dailyAllowance = Math.max(
      Math.floor((bestCaseSavings - goal) / remainingDays),
      0,
    );
  }

  return {
    monthIncome: input.monthIncome,
    monthExpenses: input.monthExpenses,
    dailyPace: input.dailyPace,
    remainingDays,
    upcomingFixedExpenses,
    projectedExpenses,
    projectedSavings,
    monthEnd: input.monthEnd,
    goal,
    goalReached,
    dailyAllowance,
    bestCaseSavings,
  };
};

export const buildWeeklySummary = (
  input: IWeeklySummaryInput,
): IWeeklySummary => {
  const ranges = getWeeklySummaryRanges(input.now, input.timezone);
  const end = new Date(input.now.getTime() + 1);
  const local = toZonedTime(input.now, input.timezone);

  const thisWeekItems = input.expenses.filter((item) =>
    inRange(item, ranges.weekStart, end),
  );
  const lastWeekItems = input.expenses.filter((item) =>
    inRange(item, ranges.lastWeekStart, ranges.weekStart),
  );
  const monthItems = input.expenses.filter((item) =>
    inRange(item, ranges.monthStart, end),
  );
  const paceItems = input.expenses.filter(
    (item) =>
      inRange(item, ranges.paceStart, end) &&
      !input.recurringTransactionIds.has(item.id),
  );

  const monthTotals = totalsByCategory(monthItems);
  const budgetsNearLimit = input.budgets
    .map((budget) => ({
      category: budget.category,
      limit: budget.limit,
      spent: sumCategorySpent(monthTotals, budget.category),
    }))
    .filter(
      (budget) =>
        getBudgetAlertLevel(budget.spent, budget.limit) >=
        BUDGET_WARNING_PERCENT,
    )
    .sort((a, b) => b.spent * a.limit - a.spent * b.limit);

  const dailyPace = Math.round(
    sum(paceItems) / getPaceDays(input, ranges.paceStart),
  );

  const localWeekStart = startOfWeek(local, { weekStartsOn: 1 });

  return {
    weekStart: ranges.weekStart,
    weekStartLocal: localWeekStart,
    weekEndLocal: addDays(localWeekStart, 6),
    thisWeek: sum(thisWeekItems),
    thisWeekCount: thisWeekItems.length,
    lastWeek: sum(lastWeekItems),
    topCategories: totalsByCategory(thisWeekItems).slice(
      0,
      TOP_CATEGORIES_LIMIT,
    ),
    budgetsNearLimit,
    forecast: buildMonthForecast({
      monthIncome: input.monthIncome,
      monthExpenses: sum(monthItems),
      dailyPace,
      remainingDays: getDaysInMonth(local) - getDate(local),
      upcomingFixedExpenses: input.upcomingFixedExpenses,
      goal: input.savingsGoal,
      monthEnd: endOfMonth(local),
    }),
  };
};

/** Nothing to say: no spending in two weeks and no income this month. */
export const isWeeklySummaryEmpty = (summary: IWeeklySummary) =>
  summary.thisWeek === 0 &&
  summary.lastWeek === 0 &&
  summary.forecast.monthIncome === 0 &&
  summary.forecast.monthExpenses === 0;

const categoryLabel = (category: string) =>
  category.startsWith("#") ? category : `#${category}`;

const percentOf = (part: number, whole: number) =>
  whole > 0 ? Math.round((part * 100) / whole) : 0;

const formatWeekComparison = (
  thisWeek: number,
  lastWeek: number,
  currency: string,
) => {
  if (lastWeek === 0) {
    return thisWeek === 0 ? null : "Nothing was spent last week.";
  }

  const last = formatMoney(lastWeek, currency);

  if (thisWeek === lastWeek) {
    return `Same as last week (${last}).`;
  }

  const change = Math.abs(percentOf(thisWeek - lastWeek, lastWeek));

  return thisWeek > lastWeek
    ? `${emoji.get("arrow_up")} ${change}% more than last week (${last})`
    : `${emoji.get("arrow_down")} ${change}% less than last week (${last})`;
};

const formatForecast = (forecast: IMonthForecast, currency: string) => {
  const money = (amount: number) => formatMoney(amount, currency);
  const monthEndLabel = format(forecast.monthEnd, "d MMM");
  const lines = [`${emoji.get("crystal_ball")} Month-end forecast`];

  if (forecast.remainingDays > 0) {
    lines.push(`Spending pace: ${money(forecast.dailyPace)} a day`);
  }

  if (forecast.upcomingFixedExpenses > 0) {
    lines.push(
      `Recurring payments still due: ${money(forecast.upcomingFixedExpenses)}`,
    );
  }

  lines.push(
    `Expected savings by ${monthEndLabel}: ${money(forecast.projectedSavings)}`,
  );

  if (forecast.monthIncome === 0) {
    lines.push("No income recorded this month yet.");
  }

  if (forecast.goal == null) {
    lines.push(
      `Set a monthly savings goal with /${COMMAND_NAMES.SAVINGS_GOAL} to see whether you will reach it.`,
    );
    return lines.join("\n");
  }

  const goal = money(forecast.goal);

  if (forecast.goalReached) {
    lines.push(
      `${emoji.get("white_check_mark")} On track for your ${goal} savings goal.`,
    );
    return lines.join("\n");
  }

  lines.push(
    `${emoji.get("x")} At this pace you will miss your ${goal} goal by ${money(
      forecast.goal - forecast.projectedSavings,
    )}.`,
  );

  if (forecast.dailyAllowance == null) {
    return lines.join("\n");
  }

  if (forecast.dailyAllowance > 0) {
    lines.push(
      `To reach it, spend up to ${money(forecast.dailyAllowance)} a day for the remaining ${forecast.remainingDays} ${
        forecast.remainingDays === 1 ? "day" : "days"
      }.`,
    );
  } else {
    lines.push(
      `The goal is out of reach this month: even with no more spending you would save ${money(
        forecast.bestCaseSavings,
      )}.`,
    );
  }

  return lines.join("\n");
};

export const formatWeeklySummary = (
  summary: IWeeklySummary,
  currency: string,
) => {
  const money = (amount: number) => formatMoney(amount, currency);
  const period = `${format(summary.weekStartLocal, "d MMM")} – ${format(
    summary.weekEndLocal,
    "d MMM",
  )}`;
  const sections: string[] = [];

  const spentLines = [
    `${emoji.get("bar_chart")} Weekly summary, ${period}`,
    "",
    `Spent this week: ${money(summary.thisWeek)} (${summary.thisWeekCount} ${
      summary.thisWeekCount === 1 ? "transaction" : "transactions"
    })`,
  ];
  const comparison = formatWeekComparison(
    summary.thisWeek,
    summary.lastWeek,
    currency,
  );

  if (comparison) {
    spentLines.push(comparison);
  }

  sections.push(spentLines.join("\n"));

  if (summary.topCategories.length) {
    sections.push(
      [
        "Top categories:",
        ...summary.topCategories.map(
          (item, index) =>
            `${index + 1}. ${categoryLabel(item.category)}: ${money(
              item.total,
            )} (${percentOf(item.total, summary.thisWeek)}%)`,
        ),
      ].join("\n"),
    );
  }

  if (summary.budgetsNearLimit.length) {
    sections.push(
      [
        "Budgets close to the limit:",
        ...summary.budgetsNearLimit.map((budget) =>
          buildBudgetStatusLine({ ...budget, currency }),
        ),
      ].join("\n"),
    );
  }

  sections.push(formatForecast(summary.forecast, currency));

  return sections.join("\n\n");
};
