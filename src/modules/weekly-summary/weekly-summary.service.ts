import { SessionData } from "@/types/app-context.interface";
import { transactionService } from "@/modules/transaction";
import { recurringPaymentService } from "@/modules/recurring-payment/recurring-payment.service";
import { getBaseCurrency } from "@/modules/currency/money";
import { resolveReminderTimezone } from "@/helpers/reminderSchedule.helper";
import {
  buildWeeklySummary,
  formatWeeklySummary,
  getWeeklySummaryRanges,
  isWeeklySummaryEmpty,
} from "./weekly-summary";

class WeeklySummaryService {
  /**
   * The weekly summary text for this user, or null when there is nothing
   * to report (no spending in two weeks and no income this month).
   */
  async buildMessage(
    key: string,
    session: SessionData | null,
    now = new Date(),
  ): Promise<string | null> {
    const timezone = resolveReminderTimezone(session?.timezone);
    const ranges = getWeeklySummaryRanges(now, timezone);

    const [
      expenses,
      monthIncome,
      recurringTransactionIds,
      upcomingFixedExpenses,
      firstRecordAt,
    ] = await Promise.all([
      transactionService.listExpensesInRange(key, ranges.loadFrom, now),
      transactionService.sumIncomeInRange(key, ranges.monthStart, now),
      recurringPaymentService.getRecordedTransactionIds(key, ranges.loadFrom),
      recurringPaymentService.getUpcomingThisMonth(key, session, now),
      transactionService.getFirstRecordDate(key),
    ]);

    const summary = buildWeeklySummary({
      now,
      timezone,
      expenses,
      monthIncome,
      recurringTransactionIds,
      upcomingFixedExpenses,
      firstRecordAt,
      savingsGoal: session?.monthlySavingsGoal ?? null,
      budgets: session?.categoryBudgets ?? [],
    });

    if (isWeeklySummaryEmpty(summary)) {
      return null;
    }

    return formatWeeklySummary(summary, getBaseCurrency(session));
  }
}

export const weeklySummaryService = new WeeklySummaryService();
