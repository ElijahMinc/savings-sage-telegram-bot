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
  /**
   * Day-to-day spending recorded today. It is left out of the daily limit so
   * the limit stays fixed for the whole day instead of shrinking with every
   * purchase. Omit to base the limit on all expenses so far.
   */
  expensesToday?: number;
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
  const budgetAtStartOfDay =
    remainingExpenseBudget + Math.max(input.expensesToday ?? 0, 0);
  const autoDailyLimit = Math.max(
    Math.floor(budgetAtStartOfDay / remainingDays),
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
