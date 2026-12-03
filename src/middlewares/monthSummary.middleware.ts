import { endOfMonth, subMonths } from "date-fns";
import { IBotContext } from "@/types/app-context.interface";
import { getSessionKeyFromContext } from "@/helpers/getSessionKey.helper";
import { getBaseCurrency } from "@/modules/currency";
import {
  formatMonthName,
  formatMonthSummary,
  monthSummaryService,
  toMonthKey,
} from "@/modules/month-summary";

/**
 * On the first interaction in a new month, sends the user a summary of the
 * previous month (income, expenses, result, top categories, carry-over).
 */
export const monthSummaryMiddleware =
  () => async (ctx: IBotContext, next: () => Promise<void>) => {
    const key = getSessionKeyFromContext(ctx);
    const now = new Date();
    const currentMonthKey = toMonthKey(now);

    if (key && ctx.session.lastMonthSummaryShownFor !== currentMonthKey) {
      ctx.session.lastMonthSummaryShownFor = currentMonthKey;

      try {
        const previousMonth = subMonths(now, 1);
        const totals = await monthSummaryService.getMonthTotals(
          key,
          previousMonth,
        );

        if (totals.transactionCount > 0) {
          const totalSavings = await monthSummaryService.getTotalSavings(
            key,
            endOfMonth(previousMonth),
          );

          await ctx.reply(
            formatMonthSummary(totals, {
              title: `${formatMonthName(previousMonth)} summary`,
              savingsGoal: ctx.session.monthlySavingsGoal,
              carriedOverTo: now,
              totalSavings,
              currency: getBaseCurrency(ctx.session),
            }),
          );
        }
      } catch (error) {
        console.error("Failed to send previous month summary:", error);
      }
    }

    await next();
  };
