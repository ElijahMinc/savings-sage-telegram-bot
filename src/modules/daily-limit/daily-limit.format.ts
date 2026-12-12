import * as emoji from "node-emoji";
import { COMMAND_NAMES } from "@/constants";
import { formatAmount } from "@/helpers/money.helper";
import { formatMoney } from "@/modules/currency/money";
import type { IExpenseLimitResult } from "@/modules/transaction/expense-limit.service";

/**
 * The block shown under every recorded expense: what was spent today against
 * the daily limit, what is left (or how much it went over), and what is left
 * for the month.
 */
export const formatDailyLimitStatus = (
  result: Pick<
    IExpenseLimitResult,
    | "totalExpensesToday"
    | "dailyLimit"
    | "isLimitExceeded"
    | "overspentAmount"
    | "snapshot"
  >,
  currency: string,
) => {
  const { totalExpensesToday, dailyLimit, snapshot } = result;

  if (dailyLimit == null || snapshot == null) {
    return `Today: ${formatMoney(totalExpensesToday, currency)}
Set /${COMMAND_NAMES.SAVINGS_GOAL} <monthly-goal> to get a daily limit.`;
  }

  const todayLine = `Today: ${formatAmount(totalExpensesToday)} / ${formatMoney(dailyLimit, currency)}`;
  const limitLine = result.isLimitExceeded
    ? `${emoji.get("warning")} Over today's limit by ${formatMoney(result.overspentAmount, currency)}`
    : `Left for today: ${formatMoney(dailyLimit - totalExpensesToday, currency)}`;
  const monthLine = `Available this month: ${formatMoney(snapshot.displayRemainingExpenseBudget, currency)}`;
  const incomeLine = snapshot.isIncomeExceeded
    ? `\n${emoji.get("warning")} You've exceeded your income`
    : "";

  return `${todayLine}\n${limitLine}\n${monthLine}${incomeLine}`;
};
