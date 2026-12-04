import { endOfMonth, format, startOfMonth } from "date-fns";
import { lookupHash } from "@/security/data-crypto";
import { getBaseCurrency } from "@/modules/currency/money";
import { SessionData } from "@/types/app-context.interface";
import {
  BudgetAlertLevel,
  budgetCategoryKey,
  buildBudgetAlertMessage,
  buildBudgetStatusLine,
  findCategoryBudget,
  getBudgetAlertLevel,
  sumCategorySpent,
} from "./category-budget";

const monthOf = (now: Date) => format(now, "yyyy-MM");

const categoryHashOf = (category: string) =>
  lookupHash(`budget:${budgetCategoryKey(category)}`);

/** Where "which warning was already sent" is kept. */
export interface IBudgetAlertStore {
  /** Moves the level up; true only for the call that moved it. */
  raise(
    key: string,
    month: string,
    categoryHash: string,
    level: number,
  ): Promise<boolean>;
  /** Moves the level down (spending went down), so the warning can repeat. */
  lower(
    key: string,
    month: string,
    categoryHash: string,
    level: number,
  ): Promise<void>;
  reset(key: string, month: string, categoryHash: string): Promise<void>;
}

export type CategoryTotalsLoader = (
  key: string,
  start: Date,
  end: Date,
) => Promise<{ category: string; total: number }[]>;

export class CategoryBudgetService {
  constructor(
    private readonly store: IBudgetAlertStore,
    private readonly loadTotals: CategoryTotalsLoader,
  ) {}

  /**
   * Call after an expense in `category` was added or changed. Returns a
   * warning to show the user when the category crossed 70% or 100% of its
   * monthly budget for the first time this month, otherwise null.
   */
  async checkAfterExpense(input: {
    key: string;
    session: SessionData;
    category: string | null | undefined;
    now?: Date;
  }): Promise<string | null> {
    const budget = findCategoryBudget(
      input.session.categoryBudgets,
      input.category,
    );

    if (!budget) {
      return null;
    }

    const now = input.now ?? new Date();
    const totals = await this.loadTotals(
      input.key,
      startOfMonth(now),
      endOfMonth(now),
    );
    const spent = sumCategorySpent(totals, budget.category);
    const level = getBudgetAlertLevel(spent, budget.limit);
    const month = monthOf(now);
    const categoryHash = categoryHashOf(budget.category);

    await this.store.lower(input.key, month, categoryHash, level);

    if (level === 0) {
      return null;
    }

    const isNew = await this.store.raise(input.key, month, categoryHash, level);

    if (!isNew) {
      return null;
    }

    return buildBudgetAlertMessage({
      category: budget.category,
      spent,
      limit: budget.limit,
      level: level as Exclude<BudgetAlertLevel, 0>,
      currency: getBaseCurrency(input.session),
    });
  }

  /** After a budget is set or changed, its warnings start over. */
  async resetAlerts(key: string, category: string, now = new Date()) {
    await this.store.reset(key, monthOf(now), categoryHashOf(category));
  }

  /** One line per budget with this month's spending. */
  async getStatusLines(key: string, session: SessionData, now = new Date()) {
    const budgets = session.categoryBudgets ?? [];

    if (!budgets.length) {
      return [];
    }

    const totals = await this.loadTotals(
      key,
      startOfMonth(now),
      endOfMonth(now),
    );
    const currency = getBaseCurrency(session);

    return budgets.map((budget) =>
      buildBudgetStatusLine({
        category: budget.category,
        spent: sumCategorySpent(totals, budget.category),
        limit: budget.limit,
        currency,
      }),
    );
  }
}
