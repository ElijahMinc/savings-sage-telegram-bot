import { format, getDaysInMonth } from "date-fns";
import { getLimitSnapshot, ILimitSnapshot } from "@/helpers/limitSnapshot.helper";

export interface IExpenseLimitSessionUpdates {
  savingsGoalExtraAmount?: number;
  savingsGoalCarryoverDate?: string;
  savingsGoalCarryoverAmount?: number;
}

export interface IExpenseLimitResult {
  totalExpensesToday: number;
  dailyLimit: number | null;
  isLimitExceeded: boolean;
  overspentAmount: number;
  snapshot: ILimitSnapshot | null;
  sessionUpdates: IExpenseLimitSessionUpdates;
}

/**
 * "Saved above goal" is tracked per month: once the last recorded day
 * belongs to an earlier month, the amount starts again from zero.
 */
export function getSavingsGoalExtraForMonth(input: {
  savingsGoalExtraAmount?: number;
  savingsGoalCarryoverDate?: string;
  now?: Date;
}): number {
  const now = input.now ?? new Date();
  const amount = input.savingsGoalExtraAmount ?? 0;

  if (
    input.savingsGoalCarryoverDate != null &&
    !input.savingsGoalCarryoverDate.startsWith(format(now, "yyyy-MM"))
  ) {
    return 0;
  }

  return amount;
}

export function computeExpenseLimitResult(input: {
  /**
   * Day-to-day spending today, compared against the daily limit. Recurring
   * payments recorded today belong in `monthlyExpenses` only.
   */
  totalExpensesToday: number;
  monthlyExpenses: number;
  monthlyIncome: number;
  monthlySavingsGoal: number | null | undefined;
  savingsGoalCarryoverDate?: string;
  savingsGoalCarryoverAmount?: number;
  savingsGoalExtraAmount?: number;
  /** Recurring payments still due this month. */
  upcomingFixedExpenses?: number;
  now?: Date;
}): IExpenseLimitResult {
  const now = input.now ?? new Date();
  const { totalExpensesToday, monthlyIncome, monthlyExpenses } = input;
  const monthlySavingsGoal = input.monthlySavingsGoal ?? null;

  const snapshot =
    monthlySavingsGoal != null
      ? getLimitSnapshot({
          monthlyIncome,
          monthlyExpenses,
          monthlySavingsGoal,
          daysInMonth: getDaysInMonth(now),
          currentDayOfMonth: now.getDate(),
          upcomingFixedExpenses: input.upcomingFixedExpenses,
          expensesToday: totalExpensesToday,
        })
      : null;

  const dailyLimit = snapshot != null ? snapshot.autoDailyLimit : null;
  const sessionUpdates: IExpenseLimitSessionUpdates = {};

  if (monthlySavingsGoal != null && dailyLimit != null) {
    const dayKey = format(now, "yyyy-MM-dd");
    const previousAppliedToday =
      input.savingsGoalCarryoverDate === dayKey
        ? (input.savingsGoalCarryoverAmount ?? 0)
        : 0;
    const currentSavedToday = Math.max(dailyLimit - totalExpensesToday, 0);
    const savingsGoalExtraDelta = currentSavedToday - previousAppliedToday;
    const currentSavingsGoalExtraAmount = getSavingsGoalExtraForMonth({
      savingsGoalExtraAmount: input.savingsGoalExtraAmount,
      savingsGoalCarryoverDate: input.savingsGoalCarryoverDate,
      now,
    });
    const nextSavingsGoalExtraAmount = Math.max(
      currentSavingsGoalExtraAmount + savingsGoalExtraDelta,
      0,
    );

    if (nextSavingsGoalExtraAmount !== (input.savingsGoalExtraAmount ?? 0)) {
      sessionUpdates.savingsGoalExtraAmount = nextSavingsGoalExtraAmount;
    }

    sessionUpdates.savingsGoalCarryoverDate = dayKey;
    sessionUpdates.savingsGoalCarryoverAmount = currentSavedToday;
  }

  const isLimitExceeded = dailyLimit != null && totalExpensesToday > dailyLimit;
  const overspentAmount = isLimitExceeded
    ? totalExpensesToday - (dailyLimit as number)
    : 0;

  return {
    totalExpensesToday,
    dailyLimit,
    isLimitExceeded,
    overspentAmount,
    snapshot,
    sessionUpdates,
  };
}
