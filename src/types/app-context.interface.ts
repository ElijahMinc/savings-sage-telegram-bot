import { Context, Scenes } from "telegraf";
import type { SceneContext } from "telegraf/scenes";
import type { ICategoryBudget } from "@/modules/category-budget/category-budget";

interface ExpenseTransactionScene extends Scenes.SceneSessionData {
  pendingAmount?: number;
  pendingAmountLabel?: string;
  pendingCategories?: string[];
  awaitingCustomCategory?: boolean;
}

interface IncomeTransactionScene extends Scenes.SceneSessionData {
  chosenCategory?: string;
}

interface TransactionsScene extends Scenes.SceneSessionData {
  currentPage?: number;
  panelMessageId?: number;
  targetTransactionId?: number;
  targetTransactionType?: TransactionType;
  editMode?: "amount" | "category";
}

/** What the user actually paid when it differs from their main currency. */
export interface IOriginalMoney {
  /** Minor units in `currency`. */
  amount: number;
  currency: string;
  /** 1 `currency` = `rate` main currency, fixed when the record was saved. */
  rate: number;
  /** "yyyy-MM-dd" of the rate. */
  rateDate: string;
}

export interface IAmountData {
  id: number;
  category: string;
  /** Minor units in `currency`, the user's main currency. All totals use it. */
  amount: number;
  currency: string;
  original?: IOriginalMoney;
  created_date: Date;
}

export type TransactionType = "expense" | "income";

export interface ITransactionRecord extends IAmountData {
  key: string;
  type: TransactionType;
}

export interface SessionData {
  monthlySavingsGoal?: number;
  savingsGoalExtraAmount?: number;
  savingsGoalCarryoverDate?: string;
  savingsGoalCarryoverAmount?: number;
  timezone?: string;
  /** Main currency: budgets, totals and reports use it. */
  baseCurrency?: string;
  /** Currency of amounts the user types; differs from the main one when travelling. */
  inputCurrency?: string;
  /** Set while the bot waits for a typed currency name. */
  currencySearchFor?: "base" | "input";
  /** "yyyy-MM" of the last month the user was shown the previous-month summary for. */
  lastMonthSummaryShownFor?: string;
  /** Monthly limits per expense category, in the main currency. */
  categoryBudgets?: ICategoryBudget[];
  /**
   * Set once the weekly summary was turned on for this chat, so turning it
   * off in /remind is not undone on the next message.
   */
  weeklySummaryEnrolled?: boolean;
}

export interface IBotContext extends Context {
  session: SessionData;
}

export type SceneContexts<Type> = Type extends "ExpenseTransactionScene"
  ? IBotContext & SceneContext<ExpenseTransactionScene>
  : Type extends "IncomeTransactionScene"
    ? IBotContext & SceneContext<IncomeTransactionScene>
    : Type extends "TransactionsScene"
      ? IBotContext & SceneContext<TransactionsScene>
      : Type extends "InputScene"
        ? IBotContext & SceneContext
        : never;
