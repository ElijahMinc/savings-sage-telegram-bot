import { endOfDay, endOfMonth, startOfDay, startOfMonth } from "date-fns";
import { transactionService } from "@/modules/transaction/transaction.service";
import {
  computeExpenseLimitResult,
  IExpenseLimitResult,
} from "@/modules/transaction/expense-limit.service";
import { recurringPaymentService } from "@/modules/recurring-payment/recurring-payment.service";
import { getBaseCurrency } from "@/modules/currency/money";
import { SessionData } from "@/types/app-context.interface";
import { formatDailyLimitStatus } from "./daily-limit.format";

export interface IDailyLimitStatus extends IExpenseLimitResult {
  /** Recurring payments recorded today: fixed costs, not day-to-day spending. */
  recurringToday: number;
  /** Ready-to-send block for the message under an expense. */
  text: string;
}

/**
 * Today's spending against the daily limit, read from the stored records so
 * it is right whichever way the expense came in (typed, phone, recurring).
 */
export const getDailyLimitStatus = async (
  key: string,
  session: SessionData | null | undefined,
  now = new Date(),
): Promise<IDailyLimitStatus> => {
  const dayStart = startOfDay(now);
  const dayEnd = endOfDay(now);
  const monthStart = startOfMonth(now);
  const monthEnd = endOfMonth(now);
  const [
    expensesToday,
    monthlyExpenses,
    monthlyIncome,
    upcomingFixedExpenses,
    recurringIds,
  ] = await Promise.all([
    transactionService.listExpensesInRange(key, dayStart, dayEnd),
    transactionService.sumExpensesInRange(key, monthStart, monthEnd),
    transactionService.sumIncomeInRange(key, monthStart, monthEnd),
    recurringPaymentService.getUpcomingThisMonth(key, session, now),
    recurringPaymentService.getRecordedTransactionIds(key, dayStart),
  ]);

  let totalToday = 0;
  let recurringToday = 0;

  for (const expense of expensesToday) {
    totalToday += expense.amount;
    if (recurringIds.has(expense.id)) {
      recurringToday += expense.amount;
    }
  }

  const result = computeExpenseLimitResult({
    totalExpensesToday: totalToday - recurringToday,
    monthlyExpenses,
    monthlyIncome,
    monthlySavingsGoal: session?.monthlySavingsGoal,
    savingsGoalCarryoverDate: session?.savingsGoalCarryoverDate,
    savingsGoalCarryoverAmount: session?.savingsGoalCarryoverAmount,
    savingsGoalExtraAmount: session?.savingsGoalExtraAmount,
    upcomingFixedExpenses,
    now,
  });

  return {
    ...result,
    recurringToday,
    text: formatDailyLimitStatus(result, getBaseCurrency(session)),
  };
};

/** Like getDailyLimitStatus, but never lets it break recording an expense. */
export const getDailyLimitStatusSafely = async (
  ...args: Parameters<typeof getDailyLimitStatus>
) => {
  try {
    return await getDailyLimitStatus(...args);
  } catch (error) {
    console.error("Daily limit check failed:", error);
    return null;
  }
};

/** Copies the "saved above goal" bookkeeping into the session. */
export const applyDailyLimitSessionUpdates = (
  session: SessionData,
  status: Pick<IExpenseLimitResult, "sessionUpdates">,
) => {
  const updates = status.sessionUpdates;

  if (updates.savingsGoalExtraAmount !== undefined) {
    session.savingsGoalExtraAmount = updates.savingsGoalExtraAmount;
  }
  if (updates.savingsGoalCarryoverDate !== undefined) {
    session.savingsGoalCarryoverDate = updates.savingsGoalCarryoverDate;
  }
  if (updates.savingsGoalCarryoverAmount !== undefined) {
    session.savingsGoalCarryoverAmount = updates.savingsGoalCarryoverAmount;
  }
};
