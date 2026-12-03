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

const formatGoalLine = (net: number, savingsGoal?: number | null) => {
  if (savingsGoal == null) {
    return null;
  }

  const status =
    net >= savingsGoal
      ? `achieved ${emoji.get("white_check_mark")}`
      : `missed by ${formatAmount(savingsGoal - net)} EUR`;

  return `Savings goal: ${formatAmount(savingsGoal)} EUR, ${status}`;
};

export const formatMonthSummary = (
  totals: IMonthTotals,
  options: {
    title: string;
    savingsGoal?: number | null;
    carriedOverTo?: Date;
    totalSavings?: number;
  },
) => {
  const lines: string[] = [
    `${emoji.get("calendar")} ${options.title}`,
    "",
  ];

  if (totals.transactionCount === 0) {
    lines.push("No transactions this month.");
  } else {
    lines.push(
      `Income: ${formatAmount(totals.income)} EUR`,
      `Expenses: ${formatAmount(totals.expenses)} EUR`,
      `Result: ${formatSignedAmount(totals.net)} EUR`,
    );

    const goalLine = formatGoalLine(totals.net, options.savingsGoal);
    if (goalLine) {
      lines.push(goalLine);
    }

    if (totals.topCategories.length) {
      lines.push("", "Top expenses:");
      totals.topCategories.forEach(({ category, total }, index) => {
        const percent =
          totals.expenses > 0 ? Math.round((total / totals.expenses) * 100) : 0;
        lines.push(
          `${index + 1}. ${category}: ${formatAmount(total)} EUR (${percent}%)`,
        );
      });
    }
  }

  if (options.carriedOverTo || options.totalSavings != null) {
    lines.push("");
  }

  if (options.carriedOverTo) {
    lines.push(
      `Carried over to ${format(options.carriedOverTo, "LLLL")}: ${formatSignedAmount(totals.net)} EUR`,
    );
  }

  if (options.totalSavings != null) {
    lines.push(
      `${emoji.get("moneybag")} Total savings: ${formatAmount(options.totalSavings)} EUR`,
    );
  }

  return lines.join("\n");
};
