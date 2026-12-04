export interface ILimitSnapshot {
  remainingDays: number;
  monthlyExpenseBudget: number;
  remainingExpenseBudget: number;
  remainingIncomeBalance: number;
  displayRemainingExpenseBudget: number;
  isIncomeExceeded: boolean;
  autoDailyLimit: number;
  /** Recurring payments still to be recorded this month, already reserved. */
  upcomingFixedExpenses: number;
}

export const getLimitSnapshot = (input: {
  monthlyIncome: number;
  monthlyExpenses: number;
  monthlySavingsGoal: number;
  daysInMonth: number;
  currentDayOfMonth: number;
  /** Recurring payments still due this month (rent, subscriptions). */
  upcomingFixedExpenses?: number;
}): ILimitSnapshot => {
  const upcomingFixedExpenses = Math.max(input.upcomingFixedExpenses ?? 0, 0);
  const remainingDays = Math.max(
    input.daysInMonth - input.currentDayOfMonth + 1,
    1,
  );

  const monthlyExpenseBudget = input.monthlyIncome - input.monthlySavingsGoal;
  const remainingExpenseBudget =
    monthlyExpenseBudget - input.monthlyExpenses - upcomingFixedExpenses;
  const remainingIncomeBalance = input.monthlyIncome - input.monthlyExpenses;
  const isIncomeExceeded = remainingIncomeBalance < 0;
  const displayRemainingExpenseBudget = isIncomeExceeded
    ? remainingIncomeBalance
    : remainingExpenseBudget;
  const autoDailyLimit = Math.max(
    Math.floor(remainingExpenseBudget / remainingDays),
    0,
  );

  return {
    remainingDays,
    monthlyExpenseBudget,
    remainingExpenseBudget,
    remainingIncomeBalance,
    displayRemainingExpenseBudget,
    isIncomeExceeded,
    autoDailyLimit,
    upcomingFixedExpenses,
  };
};
