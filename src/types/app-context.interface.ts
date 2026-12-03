import { Context, Scenes } from "telegraf";
import type { SceneContext } from "telegraf/scenes";

export enum CURRENCIES {
  DOLLAR = "USD",
  EURO = "EUR",
  GRIVNA = "UAH",
}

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

export interface IAmountData {
  id: number;
  category: string;
  amount: number;
  currency: string;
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
  /** "yyyy-MM" of the last month the user was shown the previous-month summary for. */
  lastMonthSummaryShownFor?: string;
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
