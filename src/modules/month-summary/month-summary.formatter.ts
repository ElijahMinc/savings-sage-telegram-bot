import { format, isValid, parse } from "date-fns";
import * as emoji from "node-emoji";
import { formatAmount } from "@/helpers/money.helper";

export interface IMonthTotals {
  month: Date;
  income: number;
  expenses: number;
  net: number;
  transactionCount: number;
  topCategories: { category: string; total: number }[];
}

const MONTH_KEY_FORMAT = "yyyy-MM";

export const toMonthKey = (date: Date) => format(date, MONTH_KEY_FORMAT);

export const parseMonthKey = (monthKey: string): Date | null => {
  if (!/^\d{4}-\d{2}$/.test(monthKey)) {
    return null;
  }

  const date = parse(monthKey, MONTH_KEY_FORMAT, new Date());
  return isValid(date) ? date : null;
};

export const formatMonthName = (date: Date) => format(date, "LLLL yyyy");

export const formatSignedAmount = (amount: number) =>
  `${amount > 0 ? "+" : ""}${formatAmount(amount)}`;

const formatGoalLine = (
  net: number,
  savingsGoal: number | null | undefined,
  currency: string,
) => {
  if (savingsGoal == null) {
    return null;
  }

  const status =
    net >= savingsGoal
      ? `achieved ${emoji.get("white_check_mark")}`
      : `missed by ${formatAmount(savingsGoal - net)} ${currency}`;

  return `Savings goal: ${formatAmount(savingsGoal)} ${currency}, ${status}`;
};

export const formatMonthSummary = (
  totals: IMonthTotals,
  options: {
    title: string;
    savingsGoal?: number | null;
    carriedOverTo?: Date;
    totalSavings?: number;
    /** Main currency of the amounts. */
    currency?: string;
  },
) => {
  const currency = options.currency ?? "EUR";
  const lines: string[] = [
    `${emoji.get("calendar")} ${options.title}`,
    "",
  ];

  if (totals.transactionCount === 0) {
    lines.push("No transactions this month.");
  } else {
    lines.push(
      `Income: ${formatAmount(totals.income)} ${currency}`,
      `Expenses: ${formatAmount(totals.expenses)} ${currency}`,
      `Result: ${formatSignedAmount(totals.net)} ${currency}`,
    );

    const goalLine = formatGoalLine(totals.net, options.savingsGoal, currency);
    if (goalLine) {
      lines.push(goalLine);
    }

    if (totals.topCategories.length) {
      lines.push("", "Top expenses:");
      totals.topCategories.forEach(({ category, total }, index) => {
        const percent =
          totals.expenses > 0 ? Math.round((total / totals.expenses) * 100) : 0;
        lines.push(
          `${index + 1}. ${category}: ${formatAmount(total)} ${currency} (${percent}%)`,
        );
      });
    }
  }

  if (options.carriedOverTo || options.totalSavings != null) {
    lines.push("");
  }

  if (options.carriedOverTo) {
    lines.push(
      `Carried over to ${format(options.carriedOverTo, "LLLL")}: ${formatSignedAmount(totals.net)} ${currency}`,
    );
  }

  if (options.totalSavings != null) {
    lines.push(
      `${emoji.get("moneybag")} Total savings: ${formatAmount(options.totalSavings)} ${currency}`,
    );
  }

  return lines.join("\n");
};
