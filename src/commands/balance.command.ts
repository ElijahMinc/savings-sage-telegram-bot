import { Telegraf } from "telegraf";
import { IBotContext } from "@/types/app-context.interface";
import { Command } from "./command.class";
import { COMMAND_NAMES } from "@/constants";
import { getSessionKeyFromContext } from "@/helpers/getSessionKey.helper";
import { transactionService } from "@/modules/transaction";
import { formatAmount } from "@/helpers/money.helper";
import {
  endOfDay,
  endOfMonth,
  format,
  getDaysInMonth,
  startOfDay,
  startOfMonth,
} from "date-fns";
import { getLimitSnapshot } from "@/helpers/limitSnapshot.helper";
import * as emoji from "node-emoji";
import { getBaseCurrency } from "@/modules/currency";
import {
  formatSignedAmount,
  monthSummaryService,
} from "@/modules/month-summary";
import { recurringPaymentService } from "@/modules/recurring-payment";

export class BalanceCommand extends Command {
  constructor(public bot: Telegraf<IBotContext>) {
    super(bot);
  }

  handle(): void {
    this.bot.command(COMMAND_NAMES.BALANCE, async (ctx) => {
      const key = getSessionKeyFromContext(ctx);

      if (!key) {
        await ctx.reply("Cannot resolve session key for current chat");
        return;
      }

      const now = new Date();
      const currency = getBaseCurrency(ctx.session);
      const [
        spentToday,
        monthlyIncome,
        monthlyExpenses,
        carryOver,
        totalSavings,
        upcomingFixedExpenses,
      ] = await Promise.all([
        transactionService.sumExpensesInRange(key, startOfDay(now), endOfDay(now)),
        transactionService.sumIncomeInRange(
          key,
          startOfMonth(now),
          endOfMonth(now),
        ),
        transactionService.sumExpensesInRange(
          key,
          startOfMonth(now),
          endOfMonth(now),
        ),
        monthSummaryService.getCarryOver(key, now),
        monthSummaryService.getTotalSavings(key, now),
        recurringPaymentService.getUpcomingThisMonth(key, ctx.session, now),
      ]);

      const savingsLines = `Carried over from ${format(carryOver.previousMonth, "LLLL")}: ${formatSignedAmount(carryOver.amount)} ${currency}
${emoji.get("moneybag")} Total savings: ${formatAmount(totalSavings)} ${currency}`;

      const monthlySavingsGoal = ctx.session.monthlySavingsGoal;
      const dailyLimitSnapshot =
        monthlySavingsGoal != null
          ? getLimitSnapshot({
              monthlyIncome,
              monthlyExpenses,
              monthlySavingsGoal,
              daysInMonth: getDaysInMonth(now),
              currentDayOfMonth: now.getDate(),
              upcomingFixedExpenses,
            })
          : null;
      const amountPerDay =
        dailyLimitSnapshot != null ? dailyLimitSnapshot.autoDailyLimit : null;
      const todayLine =
        amountPerDay != null
          ? `Today: ${formatAmount(spentToday)} / ${formatAmount(amountPerDay)} ${currency}`
          : `Today: ${formatAmount(spentToday)} ${currency}`;

      const overspendAmount = monthlyExpenses - monthlyIncome;
      const savingsGoalLine =
        monthlySavingsGoal != null
          ? `${formatAmount(monthlySavingsGoal)} ${currency}`
          : `Not set. Use /${COMMAND_NAMES.SAVINGS_GOAL} <monthly_savings_goal>.`;
      const monthBalanceWithSavingsGoalLine =
        monthlySavingsGoal != null
          ? `${formatAmount(monthlyIncome - monthlyExpenses - monthlySavingsGoal - upcomingFixedExpenses)} ${currency}`
          : `Not available. Set /${COMMAND_NAMES.SAVINGS_GOAL} <monthly_savings_goal>.`;
      const fixedLine = upcomingFixedExpenses
        ? `\n${emoji.get("repeat")} Recurring payments still due this month: ${formatAmount(upcomingFixedExpenses)} ${currency} (/${COMMAND_NAMES.RECURRING})`
        : "";

      const message =
        overspendAmount > 0
          ? `Balance

${todayLine}

${emoji.get("warning")} Over budget by ${formatAmount(overspendAmount)} ${currency}
(Income ${formatAmount(monthlyIncome)} / Expenses ${formatAmount(monthlyExpenses)})

Month balance (with savings goal): ${monthBalanceWithSavingsGoalLine}${fixedLine}

Savings goal: ${savingsGoalLine}

${savingsLines}`
          : `Balance

${todayLine}

Month balance: ${formatAmount(monthlyIncome - monthlyExpenses)} ${currency} ${emoji.get("white_check_mark")}
(${formatAmount(monthlyIncome)} in / ${formatAmount(monthlyExpenses)} out)

Month balance (with savings goal): ${monthBalanceWithSavingsGoalLine}${fixedLine}

Savings goal: ${savingsGoalLine}

${savingsLines}`;

      await ctx.reply(message);
    });
  }
}
