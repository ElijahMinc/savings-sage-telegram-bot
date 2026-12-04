import { Markup, Telegraf } from "telegraf";
import { Command } from "./command.class";
import {
  COMMAND_NAMES,
  DEFAULT_EXPENSE_CATEGORIES,
  DEFAULT_INCOME_CATEGORIES,
  START_COMMAND_MESSAGE,
} from "@/constants";
import { containsSlash } from "@/helpers/containsHash.helper";
import { getSessionKeyFromContext } from "@/helpers/getSessionKey.helper";
import {
  transactionService,
  computeExpenseLimitResult,
} from "@/modules/transaction";
import { endOfDay, endOfMonth, startOfDay, startOfMonth } from "date-fns";
import {
  IAmountData,
  TransactionType,
  IBotContext,
} from "@/types/app-context.interface";
import * as emoji from "node-emoji";
import { formatAmount } from "@/helpers/money.helper";
import {
  currencyService,
  formatMoney,
  formatRecordMoney,
  getBaseCurrency,
  getInputCurrency,
  isSupportedCurrency,
  parseMoneyInput,
} from "@/modules/currency";
import {
  describeFxError,
  ensureBaseCurrency,
  promptCurrencyOnboarding,
} from "./currency.command";
import { recurringPaymentService } from "@/modules/recurring-payment";
import {
  getTopCategoriesByUsage,
  mergeCategories,
  sanitizeCategory,
} from "@/helpers/categoryOptions.helper";
import { checkBudgetSafely } from "@/modules/category-budget";

interface IQuickTransactionInput {
  amount: number;
  type: TransactionType;
  /** Currency typed with the amount; otherwise the user's input currency. */
  currency?: string;
  category?: string;
}

interface IPendingQuickTransaction {
  amount: number;
  type: TransactionType;
  currency?: string;
  categories: string[];
  awaitingCustomCategory?: boolean;
  promptMessageId?: number;
}

const DEFAULT_EXPENSE_CATEGORY = "Other";
const DEFAULT_INCOME_CATEGORY = "Other";
const MAX_RECENT_CATEGORIES = 5;
const QUICK_CATEGORY_CALLBACK_PREFIX = "quick_tx_category_";
const QUICK_CATEGORY_OTHER = "quick_tx_other";
const QUICK_CATEGORY_CANCEL = "quick_tx_cancel";
const QUICK_TRANSACTION_RULES_MESSAGE = `Enter quick transaction in one of these formats:
450
450 taxi
+50000
+50000 salary
12 usd taxi`;

export class StartCommand extends Command {
  private pendingQuickTransactions = new Map<
    string,
    IPendingQuickTransaction
  >();

  constructor(public bot: Telegraf<IBotContext>) {
    super(bot);
  }

  private parseQuickTransactionInput(
    text: string,
  ): IQuickTransactionInput | null {
    const parsed = parseMoneyInput(text, { allowIncomeSign: true });

    if (!parsed) {
      return null;
    }

    const category = sanitizeCategory(parsed.rest);
    const type: TransactionType = parsed.isIncome ? "income" : "expense";

    return {
      amount: parsed.amount,
      type,
      ...(parsed.currency ? { currency: parsed.currency } : {}),
      ...(category ? { category } : {}),
    };
  }

  private hasActiveScene(ctx: IBotContext) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sceneContext = (ctx as any).scene;
    return Boolean(sceneContext?.current);
  }

  private getDefaultCategories(type: TransactionType) {
    return type === "income"
      ? DEFAULT_INCOME_CATEGORIES
      : DEFAULT_EXPENSE_CATEGORIES;
  }

  private buildCategoryPickerKeyboard(categories: string[]) {
    const rows = [];

    for (let i = 0; i < categories.length; i += 3) {
      rows.push(
        categories
          .slice(i, i + 3)
          .map((category, idx) =>
            Markup.button.callback(
              category,
              `${QUICK_CATEGORY_CALLBACK_PREFIX}${i + idx}`,
            ),
          ),
      );
    }

    rows.push([Markup.button.callback("Custom", QUICK_CATEGORY_OTHER)]);
    rows.push([Markup.button.callback("Cancel", QUICK_CATEGORY_CANCEL)]);

    return Markup.inlineKeyboard(rows);
  }

  private async getCategoryPickerOptions(key: string, type: TransactionType) {
    const transactions =
      type === "income"
        ? await transactionService.getIncomeByKey(key)
        : await transactionService.getExpensesByKey(key);
    const recentCategories = getTopCategoriesByUsage(
      transactions,
      MAX_RECENT_CATEGORIES,
    );

    return mergeCategories(recentCategories, this.getDefaultCategories(type));
  }

  private async showCategoryPicker(
    ctx: IBotContext,
    key: string,
    input: IQuickTransactionInput,
  ) {
    const categories = await this.getCategoryPickerOptions(key, input.type);
    const transactionTypeLabel = input.type === "income" ? "income" : "expense";
    const amountLabel = formatMoney(
      input.amount,
      input.currency ?? getInputCurrency(ctx.session),
    );

    const sent = await ctx.reply(
      `Choose category for ${transactionTypeLabel} ${amountLabel}:`,
      this.buildCategoryPickerKeyboard(categories),
    );

    this.pendingQuickTransactions.set(key, {
      amount: input.amount,
      type: input.type,
      currency: input.currency,
      categories,
      awaitingCustomCategory: false,
      promptMessageId: sent.message_id,
    });
  }

  private async editPendingPickerMessage(
    ctx: IBotContext,
    key: string,
    text: string,
    keyboard?: ReturnType<typeof Markup.inlineKeyboard>,
  ) {
    const pending = this.pendingQuickTransactions.get(key);
    const chatId = ctx.chat?.id;
    const messageId = pending?.promptMessageId;

    if (!chatId || !messageId) {
      if (keyboard) {
        await ctx.reply(text, keyboard);
        return;
      }

      await ctx.reply(text);
      return;
    }

    try {
      await ctx.telegram.editMessageText(chatId, messageId, undefined, text, {
        ...(keyboard ? { reply_markup: keyboard.reply_markup } : {}),
      });
    } catch {
      if (keyboard) {
        await ctx.reply(text, keyboard);
        return;
      }

      await ctx.reply(text);
    }
  }

  private async persistQuickTransaction(
    ctx: IBotContext,
    input: IQuickTransactionInput,
    categoryOverride?: string,
  ) {
    const key = getSessionKeyFromContext(ctx);

    if (!key) {
      await ctx.reply("Cannot resolve session key for current chat");
      return null;
    }

    const category =
      categoryOverride ??
      input.category ??
      (input.type === "income"
        ? DEFAULT_INCOME_CATEGORY
        : DEFAULT_EXPENSE_CATEGORY);
    const categoryLabel = category.startsWith("#") ? category : `#${category}`;
    const currencyNote = ensureBaseCurrency(ctx) ?? "";
    const baseCurrency = getBaseCurrency(ctx.session);
    const createdDate = new Date();
    let money: Awaited<ReturnType<typeof currencyService.toRecordMoney>>;

    try {
      money = await currencyService.toRecordMoney(
        ctx.session,
        input.amount,
        input.currency ?? getInputCurrency(ctx.session),
        createdDate,
      );
    } catch (error) {
      const message = describeFxError(error);

      if (message) {
        return message;
      }

      throw error;
    }

    const transaction: IAmountData = {
      id: Date.now(),
      ...money,
      category,
      created_date: createdDate,
    };

    if (input.type === "income") {
      await transactionService.addIncome(key, transaction);
      return `+${formatRecordMoney(transaction)} | ${categoryLabel}${currencyNote}`;
    }

    await transactionService.addExpense(key, transaction);

    const now = new Date();
    const dayStart = startOfDay(now);
    const dayEnd = endOfDay(now);
    const monthStart = startOfMonth(now);
    const monthEnd = endOfMonth(now);
    const [
      totalExpensesToday,
      monthlyExpenses,
      monthlyIncome,
      upcomingFixedExpenses,
    ] = await Promise.all([
      transactionService.sumExpensesInRange(key, dayStart, dayEnd),
      transactionService.sumExpensesInRange(key, monthStart, monthEnd),
      transactionService.sumIncomeInRange(key, monthStart, monthEnd),
      recurringPaymentService.getUpcomingThisMonth(key, ctx.session, now),
    ]);

    const {
      dailyLimit,
      isLimitExceeded,
      overspentAmount,
      snapshot,
      sessionUpdates,
    } = computeExpenseLimitResult({
      totalExpensesToday,
      monthlyExpenses,
      monthlyIncome,
      monthlySavingsGoal: ctx.session.monthlySavingsGoal,
      savingsGoalCarryoverDate: ctx.session.savingsGoalCarryoverDate,
      savingsGoalCarryoverAmount: ctx.session.savingsGoalCarryoverAmount,
      savingsGoalExtraAmount: ctx.session.savingsGoalExtraAmount,
      upcomingFixedExpenses,
      now,
    });

    if (sessionUpdates.savingsGoalExtraAmount !== undefined) {
      ctx.session.savingsGoalExtraAmount =
        sessionUpdates.savingsGoalExtraAmount;
    }
    if (sessionUpdates.savingsGoalCarryoverDate !== undefined) {
      ctx.session.savingsGoalCarryoverDate =
        sessionUpdates.savingsGoalCarryoverDate;
    }
    if (sessionUpdates.savingsGoalCarryoverAmount !== undefined) {
      ctx.session.savingsGoalCarryoverAmount =
        sessionUpdates.savingsGoalCarryoverAmount;
    }

    const isLimitConfigured = dailyLimit != null;

    const limitStatusLine = !isLimitConfigured
      ? `Use /${COMMAND_NAMES.SAVINGS_GOAL} <monthly-goal> to configure today's limit.`
      : isLimitExceeded
        ? `${emoji.get("warning")} ${formatMoney(overspentAmount, baseCurrency)} over today's limit`
        : `Today: ${formatAmount(totalExpensesToday)} / ${formatMoney(dailyLimit, baseCurrency)}`;

    const monthProgressLine =
      snapshot != null
        ? `Available this month: ${formatMoney(snapshot.displayRemainingExpenseBudget, baseCurrency)}`
        : `Available this month: Set /${COMMAND_NAMES.SAVINGS_GOAL} <monthly-goal>.`;
    const incomeExceededLine =
      snapshot != null && snapshot.isIncomeExceeded
        ? `\n${emoji.get("warning")} You've exceeded your income`
        : "";
    const categoryToStatusSeparator =
      isLimitConfigured && !isLimitExceeded ? "\n\n" : "\n";
    const statusToMonthSeparator =
      snapshot != null && snapshot.isIncomeExceeded ? "\n\n" : "\n";
    const budgetAlert = await checkBudgetSafely({
      key,
      session: ctx.session,
      category,
      now,
    });
    const budgetAlertLine = budgetAlert ? `\n\n${budgetAlert}` : "";

    return `-${formatRecordMoney(transaction)} — ${categoryLabel}${categoryToStatusSeparator}${limitStatusLine}${statusToMonthSeparator}${monthProgressLine}${incomeExceededLine}${budgetAlertLine}${currencyNote}`;
  }

  handle(): void {
    this.bot.start(async (ctx) => {
      await ctx.reply(START_COMMAND_MESSAGE);

      if (isSupportedCurrency(ctx.session.baseCurrency)) {
        return;
      }

      const key = getSessionKeyFromContext(ctx);
      const hasRecords = key
        ? await transactionService.hasAnyTransactions(key)
        : false;

      // Existing users have always recorded in EUR.
      if (hasRecords) {
        ensureBaseCurrency(ctx);
        return;
      }

      await promptCurrencyOnboarding(ctx);
    });

    this.bot.on("text", async (ctx) => {
      if (this.hasActiveScene(ctx)) {
        return;
      }

      const messageText = ctx.message.text;
      const key = getSessionKeyFromContext(ctx);

      if (!key) {
        await ctx.reply("Cannot resolve session key for current chat");
        return;
      }

      const pending = this.pendingQuickTransactions.get(key);

      if (pending?.awaitingCustomCategory) {
        if (containsSlash(messageText)) {
          this.pendingQuickTransactions.delete(key);
          return;
        }

        const customCategory = sanitizeCategory(messageText);

        if (!customCategory) {
          await this.editPendingPickerMessage(
            ctx,
            key,
            "Category cannot be empty. Type a category.",
            Markup.inlineKeyboard([
              [Markup.button.callback("Cancel", QUICK_CATEGORY_CANCEL)],
            ]),
          );
          return;
        }

        const summary = await this.persistQuickTransaction(
          ctx,
          {
            amount: pending.amount,
            type: pending.type,
            currency: pending.currency,
          },
          customCategory,
        );

        if (summary) {
          await this.editPendingPickerMessage(ctx, key, summary);
        }

        this.pendingQuickTransactions.delete(key);
        return;
      }

      if (containsSlash(messageText)) {
        return;
      }

      const parsedInput = this.parseQuickTransactionInput(messageText);

      if (parsedInput) {
        if (parsedInput.category) {
          const summary = await this.persistQuickTransaction(ctx, parsedInput);

          if (summary) {
            await ctx.reply(summary);
          }

          return;
        }

        this.pendingQuickTransactions.delete(key);
        await this.showCategoryPicker(ctx, key, parsedInput);
        return;
      }

      await ctx.reply(
        `${QUICK_TRANSACTION_RULES_MESSAGE}

Try these commands: /${COMMAND_NAMES.TRANSACTIONS}, /${COMMAND_NAMES.BALANCE}, /${COMMAND_NAMES.SAVINGS_GOAL}, /${COMMAND_NAMES.ANALYTICS}, /${COMMAND_NAMES.REMIND}`,
      );
    });

    this.bot.action(
      new RegExp(`^${QUICK_CATEGORY_CALLBACK_PREFIX}(\\d+)$`),
      async (ctx) => {
        await ctx.answerCbQuery();

        const key = getSessionKeyFromContext(ctx);

        if (!key) {
          await ctx.reply("Cannot resolve session key for current chat");
          return;
        }

        const pending = this.pendingQuickTransactions.get(key);

        if (!pending) {
          return;
        }

        const categoryIndex = Number(ctx.match[1]);
        const category = pending.categories[categoryIndex];

        if (!category) {
          return;
        }

        const summary = await this.persistQuickTransaction(
          ctx,
          {
            amount: pending.amount,
            type: pending.type,
            currency: pending.currency,
          },
          category,
        );

        if (summary) {
          await this.editPendingPickerMessage(ctx, key, summary);
        }

        this.pendingQuickTransactions.delete(key);
      },
    );

    this.bot.action(QUICK_CATEGORY_OTHER, async (ctx) => {
      await ctx.answerCbQuery();

      const key = getSessionKeyFromContext(ctx);

      if (!key) {
        await ctx.reply("Cannot resolve session key for current chat");
        return;
      }

      const pending = this.pendingQuickTransactions.get(key);

      if (!pending) {
        return;
      }

      pending.awaitingCustomCategory = true;
      this.pendingQuickTransactions.set(key, pending);

      await this.editPendingPickerMessage(
        ctx,
        key,
        "Type a category name.",
        Markup.inlineKeyboard([
          [Markup.button.callback("Cancel", QUICK_CATEGORY_CANCEL)],
        ]),
      );
    });

    this.bot.action(QUICK_CATEGORY_CANCEL, async (ctx) => {
      await ctx.answerCbQuery();

      const key = getSessionKeyFromContext(ctx);

      if (!key) {
        await ctx.reply("Cannot resolve session key for current chat");
        return;
      }

      if (!this.pendingQuickTransactions.has(key)) {
        return;
      }

      await this.editPendingPickerMessage(ctx, key, "Cancelled.");
      this.pendingQuickTransactions.delete(key);
    });
  }
}
