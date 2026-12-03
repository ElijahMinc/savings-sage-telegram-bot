import { Markup } from "telegraf";
import { subMonths } from "date-fns";
import { IBotContext } from "@/types/app-context.interface";
import { transactionService } from "@/modules/transaction";
import { xlmxService } from "@/services/XLMX.service";
import { formatMonthName, toMonthKey } from "@/modules/month-summary";
import { getBaseCurrency } from "@/modules/currency";

export const HISTORY_CALLBACK_PREFIX = "history_month:";
export const HISTORY_EXPORT_CALLBACK_PREFIX = "history_export:";

export const anotherMonthKeyboard = (month: Date) =>
  Markup.inlineKeyboard([
    Markup.button.callback(
      "Another month",
      `${HISTORY_CALLBACK_PREFIX}${toMonthKey(subMonths(month, 1))}`,
    ),
  ]);

/** Sends the xlsx analytics report for the given calendar month. */
export const sendMonthlyReport = async (
  ctx: IBotContext,
  key: string,
  month: Date,
) => {
  const [expenses, income] = await Promise.all([
    transactionService.getExpensesByKey(key),
    transactionService.getIncomeByKey(key),
  ]);

  const { filename, readStream, hasData } =
    xlmxService.getMonthlyAnalyticsReadStream(
      expenses,
      income,
      ctx.session.monthlySavingsGoal,
      month,
      getBaseCurrency(ctx.session),
    );

  if (!hasData) {
    await ctx.reply(
      `There are no transactions in ${formatMonthName(month)}.`,
      anotherMonthKeyboard(month),
    );
    return;
  }

  await ctx.replyWithDocument(
    { source: readStream, filename },
    {
      caption: `${formatMonthName(month)} analytics report`,
      ...anotherMonthKeyboard(month),
    },
  );
};
