import { Telegraf } from "telegraf";
import * as emoji from "node-emoji";
import { IBotContext } from "@/types/app-context.interface";
import { Command } from "./command.class";
import { COMMAND_NAMES, SCENES_NAMES } from "@/constants";
import { formatAmount, parseAmount } from "@/helpers/money.helper";
import { getSessionKeyFromContext } from "@/helpers/getSessionKey.helper";
import {
  getSavingsGoalExtraForMonth,
  transactionService,
} from "@/modules/transaction";
import { getLimitSnapshot } from "@/helpers/limitSnapshot.helper";
import { getDailyLimitStatusSafely } from "@/modules/daily-limit";
import { recurringPaymentService } from "@/modules/recurring-payment";
import { endOfMonth, getDaysInMonth, startOfMonth } from "date-fns";
import { getBaseCurrency } from "@/modules/currency";

export class SavingsGoalCommand extends Command {
  constructor(public bot: Telegraf<IBotContext>) {
    super(bot);
  }

  handle(): void {
    this.bot.command(COMMAND_NAMES.SAVINGS_GOAL, async (ctx) => {
      const key = getSessionKeyFromContext(ctx);

      if (!key) {
        await ctx.reply("Cannot resolve session key for current chat");
        return;
      }

      const rawInput = ctx.message.text.split(" ").slice(1).join(" ").trim();

      // Two-step flow: /savings_goal, then the bot asks for the value.
      if (!rawInput) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await (ctx as any).scene.enter(SCENES_NAMES.SAVINGS_GOAL_SCENE);
        return;
      }

      // Shortcut: /savings_goal 500 still works.
      const result = applySavingsGoalInput(ctx, rawInput);

      if (result === "invalid") {
        await ctx.reply(SAVINGS_GOAL_INVALID_MESSAGE);
        return;
      }

      if (result === "removed") {
        await ctx.reply("Monthly savings goal has been removed.");
        return;
      }

      await replySavingsGoalStatus(ctx, key);
    });
  }
}

export const SAVINGS_GOAL_INVALID_MESSAGE =
  "Invalid value. Enter a positive amount, for example: 500 or 450,50. Send off to remove the goal.";

const REMOVE_GOAL_WORDS = ["off", "none", "reset", "clear"];

/** Applies a typed savings goal value to the session. */
export const applySavingsGoalInput = (
  ctx: IBotContext,
  rawInput: string,
): "set" | "removed" | "invalid" => {
  const input = rawInput.trim();

  if (REMOVE_GOAL_WORDS.includes(input.toLowerCase())) {
    ctx.session.monthlySavingsGoal = undefined;
    ctx.session.savingsGoalCarryoverDate = undefined;
    ctx.session.savingsGoalExtraAmount = undefined;
    ctx.session.savingsGoalCarryoverAmount = undefined;
    return "removed";
  }

  const goal = parseAmount(input);

  if (goal == null || goal <= 0) {
    return "invalid";
  }

  ctx.session.monthlySavingsGoal = goal;
  ctx.session.savingsGoalCarryoverDate = undefined;
  ctx.session.savingsGoalExtraAmount = undefined;
  ctx.session.savingsGoalCarryoverAmount = undefined;
  return "set";
};

/** Replies with the current savings goal, monthly totals and daily limit. */
export const replySavingsGoalStatus = async (ctx: IBotContext, key: string) => {
  const monthlySavingsGoal = ctx.session.monthlySavingsGoal;
  const currency = getBaseCurrency(ctx.session);

  if (monthlySavingsGoal == null) {
    await ctx.reply(
      `Savings goal is not set. Use /${COMMAND_NAMES.SAVINGS_GOAL} to set it.`,
    );
    return;
  }

  const savingsGoalExtraAmount = getSavingsGoalExtraForMonth({
    savingsGoalExtraAmount: ctx.session.savingsGoalExtraAmount,
    savingsGoalCarryoverDate: ctx.session.savingsGoalCarryoverDate,
  });

  const now = new Date();
  const monthStart = startOfMonth(now);
  const monthEnd = endOfMonth(now);
  const [monthlyIncome, monthlyExpenses, upcomingFixedExpenses] =
    await Promise.all([
      transactionService.sumIncomeInRange(key, monthStart, monthEnd),
      transactionService.sumExpensesInRange(key, monthStart, monthEnd),
      recurringPaymentService.getUpcomingThisMonth(key, ctx.session, now),
    ]);
  const snapshot = getLimitSnapshot({
    monthlyIncome,
    monthlyExpenses,
    monthlySavingsGoal,
    daysInMonth: getDaysInMonth(now),
    currentDayOfMonth: now.getDate(),
    upcomingFixedExpenses,
  });
  // The same fixed-for-the-day limit the expense messages use.
  const limitStatus = await getDailyLimitStatusSafely(key, ctx.session, now);
  const dailyLimit = limitStatus?.dailyLimit ?? snapshot.autoDailyLimit;
  const fixedLine = upcomingFixedExpenses
    ? `\n${emoji.get("repeat")} Recurring payments still due this month: ${formatAmount(upcomingFixedExpenses)} ${currency} (already set aside).`
    : "";

  const feasibilityMessage =
    snapshot.remainingExpenseBudget < 0
      ? `\n\n${emoji.get(
          "warning",
        )} Warning: expense budget is already exceeded by ${formatAmount(
          Math.abs(snapshot.remainingExpenseBudget),
        )} ${currency}.`
      : "";

  await ctx.reply(
    `${emoji.get("dart")} Monthly savings goal: ${formatAmount(
      monthlySavingsGoal,
    )} ${currency}.

${emoji.get("chart_with_upwards_trend")} Current month income: ${formatAmount(
      monthlyIncome,
    )} ${currency}.
${emoji.get("money_with_wings")} Current month expenses: ${formatAmount(
      monthlyExpenses,
    )} ${currency}.

${emoji.get("gem")} Saved above goal this month: ${formatAmount(savingsGoalExtraAmount)} ${currency}.

${emoji.get("purse")} Remaining expense budget: ${formatAmount(
      snapshot.remainingExpenseBudget,
    )} ${currency}.${fixedLine}
${emoji.get("calendar")} Auto daily expense limit: ${formatAmount(
      dailyLimit,
    )} ${currency} for ${snapshot.remainingDays} remaining day(s).${feasibilityMessage}`,
  );
};
