import { endOfMonth, startOfMonth, subMonths } from "date-fns";
import { transactionService } from "@/modules/transaction";
import { IMonthTotals } from "./month-summary.formatter";

const TOP_CATEGORIES_LIMIT = 3;
const BEGINNING_OF_TIME = new Date(0);

class MonthSummaryService {
  async getMonthTotals(key: string, month: Date): Promise<IMonthTotals> {
    const start = startOfMonth(month);
    const end = endOfMonth(month);

    const [income, expenses, categories, transactionCount] = await Promise.all(
      [
        transactionService.sumIncomeInRange(key, start, end),
        transactionService.sumExpensesInRange(key, start, end),
        transactionService.sumExpensesByCategoryInRange(key, start, end),
        transactionService.countTransactionsInRange(key, start, end),
      ],
    );

    return {
      month: start,
      income,
      expenses,
      net: income - expenses,
      transactionCount,
      topCategories: categories.slice(0, TOP_CATEGORIES_LIMIT),
    };
  }

  /** All-time income minus expenses up to and including `until`. */
  async getTotalSavings(key: string, until: Date) {
    const [income, expenses] = await Promise.all([
      transactionService.sumIncomeInRange(key, BEGINNING_OF_TIME, until),
      transactionService.sumExpensesInRange(key, BEGINNING_OF_TIME, until),
    ]);

    return income - expenses;
  }

  /** Net result of the month before `now`, which carries over into the current month. */
  async getCarryOver(key: string, now: Date) {
    const previousMonth = subMonths(now, 1);
    const [income, expenses] = await Promise.all([
      transactionService.sumIncomeInRange(
        key,
        startOfMonth(previousMonth),
        endOfMonth(previousMonth),
      ),
      transactionService.sumExpensesInRange(
        key,
        startOfMonth(previousMonth),
        endOfMonth(previousMonth),
      ),
    ]);

    return { previousMonth, amount: income - expenses };
  }
}

export const monthSummaryService = new MonthSummaryService();
