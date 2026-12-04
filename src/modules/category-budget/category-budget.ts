import * as emoji from "node-emoji";
import { sanitizeCategory } from "@/helpers/categoryOptions.helper";
import { formatMoney } from "@/modules/currency/money";

/** A monthly spending limit for one expense category. */
export interface ICategoryBudget {
  /** Category label as the user typed it; matched case-insensitively. */
  category: string;
  /** Minor units in the user's main currency. */
  limit: number;
}

/** First warning: this share of the budget is spent. */
export const BUDGET_WARNING_PERCENT = 70;

/** 0: fine, 70: warning sent, 100: budget exceeded. */
export type BudgetAlertLevel = 0 | typeof BUDGET_WARNING_PERCENT | 100;

/** How a category is compared: "#Cafe ", "cafe" and "CAFE" are the same. */
export const budgetCategoryKey = (category?: string | null) =>
  sanitizeCategory(category)?.toLowerCase() ?? null;

export const findCategoryBudget = (
  budgets: ICategoryBudget[] | undefined,
  category: string | null | undefined,
) => {
  const key = budgetCategoryKey(category);

  if (!key || !budgets?.length) {
    return null;
  }

  return (
    budgets.find((budget) => budgetCategoryKey(budget.category) === key) ?? null
  );
};

/** Adds the budget, or replaces the one for the same category. */
export const upsertCategoryBudget = (
  budgets: ICategoryBudget[] | undefined,
  budget: ICategoryBudget,
): ICategoryBudget[] => {
  const key = budgetCategoryKey(budget.category);
  const list = budgets ?? [];
  const index = list.findIndex(
    (item) => budgetCategoryKey(item.category) === key,
  );

  if (index === -1) {
    return [...list, budget];
  }

  return list.map((item, i) => (i === index ? budget : item));
};

export const removeCategoryBudget = (
  budgets: ICategoryBudget[] | undefined,
  category: string,
): { budgets: ICategoryBudget[]; removed: ICategoryBudget | null } => {
  const removed = findCategoryBudget(budgets, category);

  return {
    budgets: (budgets ?? []).filter((item) => item !== removed),
    removed,
  };
};

/** Spending of one category, summing labels that differ only in case. */
export const sumCategorySpent = (
  totals: { category: string; total: number }[],
  category: string,
) => {
  const key = budgetCategoryKey(category);

  return totals
    .filter((item) => budgetCategoryKey(item.category) === key)
    .reduce((sum, item) => sum + item.total, 0);
};

export const getBudgetAlertLevel = (
  spent: number,
  limit: number,
): BudgetAlertLevel => {
  if (limit <= 0) {
    return 0;
  }

  if (spent > limit) {
    return 100;
  }

  // Integer comparison: spent / limit >= 70%.
  if (spent * 100 >= limit * BUDGET_WARNING_PERCENT) {
    return BUDGET_WARNING_PERCENT;
  }

  return 0;
};

export const getBudgetPercent = (spent: number, limit: number) =>
  limit > 0 ? Math.floor((spent * 100) / limit) : 0;

const categoryLabel = (category: string) =>
  category.startsWith("#") ? category : `#${category}`;

export const buildBudgetAlertMessage = (input: {
  category: string;
  spent: number;
  limit: number;
  level: Exclude<BudgetAlertLevel, 0>;
  currency: string;
}) => {
  const label = categoryLabel(input.category);
  const spent = formatMoney(input.spent, input.currency);
  const limit = formatMoney(input.limit, input.currency);

  if (input.level === 100) {
    return `${emoji.get("rotating_light")} Budget for ${label} is exceeded: ${spent} of ${limit} spent this month, ${formatMoney(
      input.spent - input.limit,
      input.currency,
    )} over.`;
  }

  return `${emoji.get("warning")} ${getBudgetPercent(input.spent, input.limit)}% of the ${label} budget is spent: ${spent} of ${limit}, ${formatMoney(
    input.limit - input.spent,
    input.currency,
  )} left this month.`;
};

export const buildBudgetStatusLine = (input: {
  category: string;
  spent: number;
  limit: number;
  currency: string;
}) => {
  const level = getBudgetAlertLevel(input.spent, input.limit);
  const marker =
    level === 100
      ? ` ${emoji.get("rotating_light")}`
      : level === BUDGET_WARNING_PERCENT
        ? ` ${emoji.get("warning")}`
        : "";

  return `${categoryLabel(input.category)}: ${formatMoney(
    input.spent,
    input.currency,
  )} / ${formatMoney(input.limit, input.currency)} (${getBudgetPercent(
    input.spent,
    input.limit,
  )}%)${marker}`;
};

/** Drops malformed entries from a stored session. */
export const sanitizeCategoryBudgets = (
  value: unknown,
): ICategoryBudget[] | undefined => {
  if (!Array.isArray(value)) {
    return undefined;
  }

  const budgets = value.filter(
    (item): item is ICategoryBudget =>
      item != null &&
      typeof item === "object" &&
      typeof item.category === "string" &&
      budgetCategoryKey(item.category) != null &&
      typeof item.limit === "number" &&
      Number.isFinite(item.limit) &&
      item.limit > 0,
  );

  return budgets.length ? budgets : undefined;
};

const AMOUNT_AT_END =
  /^(.+?)\s+((?:\d{1,3}(?:[ \u00A0]\d{3})+|\d+)(?:[.,]\d{1,2})?)$/;
const AMOUNT_AT_START =
  /^((?:\d{1,3}(?:[ \u00A0]\d{3})+|\d+)(?:[.,]\d{1,2})?)\s+(.+)$/;
const REMOVE_WORDS = ["off", "none", "reset", "clear", "remove", "delete"];

export type BudgetCommandInput =
  | { action: "show" }
  | { action: "set"; category: string; amountText: string }
  | { action: "remove"; category: string }
  | { action: "invalid" };

/**
 * "/budget" shows budgets; "/budget Cafe 150", "/budget 150 Cafe" set one;
 * "/budget Cafe off" removes it.
 */
export const parseBudgetCommandInput = (raw: string): BudgetCommandInput => {
  const input = raw.replace(/\s+/g, " ").trim();

  if (!input) {
    return { action: "show" };
  }

  const words = input.split(" ");
  const last = words[words.length - 1].toLowerCase();

  if (words.length > 1 && REMOVE_WORDS.includes(last)) {
    const category = sanitizeCategory(words.slice(0, -1).join(" "));
    return category ? { action: "remove", category } : { action: "invalid" };
  }

  const atEnd = input.match(AMOUNT_AT_END);
  const atStart = atEnd ? null : input.match(AMOUNT_AT_START);
  const category = sanitizeCategory(atEnd?.[1] ?? atStart?.[2]);
  const amountText = atEnd?.[2] ?? atStart?.[1];

  if (!category || !amountText) {
    return { action: "invalid" };
  }

  return { action: "set", category, amountText };
};
