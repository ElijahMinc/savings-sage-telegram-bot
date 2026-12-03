import { Markup, Telegraf } from "telegraf";
import {
  addMonths,
  endOfMonth,
  format,
  isSameMonth,
  isAfter,
  startOfMonth,
  subMonths,
} from "date-fns";
import { IBotContext } from "@/types/app-context.interface";
import { Command } from "./command.class";
import { COMMAND_NAMES } from "@/constants";
import { getSessionKeyFromContext } from "@/helpers/getSessionKey.helper";
import { getBaseCurrency } from "@/modules/currency";
import {
  HISTORY_CALLBACK_PREFIX,
  HISTORY_EXPORT_CALLBACK_PREFIX,
  sendMonthlyReport,
} from "@/helpers/sendMonthlyReport.helper";
import {
  formatMonthName,
  formatMonthSummary,
  monthSummaryService,
  parseMonthKey,
  toMonthKey,
} from "@/modules/month-summary";


export class HistoryCommand extends Command {
  constructor(public bot: Telegraf<IBotContext>) {
    super(bot);
  }

  private async buildView(ctx: IBotContext, key: string, month: Date) {
    const now = new Date();
    const isCurrentMonth = isSameMonth(month, now);
    const totals = await monthSummaryService.getMonthTotals(key, month);
    const totalSavings = await monthSummaryService.getTotalSavings(
      key,
      isCurrentMonth ? now : endOfMonth(month),
    );

    const text = formatMonthSummary(totals, {
      title: isCurrentMonth
        ? `${formatMonthName(month)} (so far)`
        : formatMonthName(month),
      savingsGoal: ctx.session.monthlySavingsGoal,
      carriedOverTo: isCurrentMonth ? undefined : addMonths(month, 1),
      totalSavings,
      currency: getBaseCurrency(ctx.session),
    });

    const previousMonth = subMonths(month, 1);
    const nextMonth = addMonths(month, 1);
    const buttons = [
      Markup.button.callback(
        `‹ ${format(previousMonth, "LLL yyyy")}`,
        `${HISTORY_CALLBACK_PREFIX}${toMonthKey(previousMonth)}`,
      ),
    ];

    if (!isAfter(startOfMonth(nextMonth), now)) {
      buttons.push(
        Markup.button.callback(
          `${format(nextMonth, "LLL yyyy")} ›`,
          `${HISTORY_CALLBACK_PREFIX}${toMonthKey(nextMonth)}`,
        ),
      );
    }

    const rows = [buttons];

    if (totals.transactionCount > 0) {
      rows.unshift([
        Markup.button.callback(
          "Download xlsx report",
          `${HISTORY_EXPORT_CALLBACK_PREFIX}${toMonthKey(month)}`,
        ),
      ]);
    }

    return { text, keyboard: Markup.inlineKeyboard(rows) };
  }

  handle(): void {
    this.bot.command(COMMAND_NAMES.HISTORY, async (ctx) => {
      const key = getSessionKeyFromContext(ctx);

      if (!key) {
        await ctx.reply("Cannot resolve session key for current chat");
        return;
      }

      const { text, keyboard } = await this.buildView(
        ctx,
        key,
        subMonths(new Date(), 1),
      );

      await ctx.reply(text, keyboard);
    });

    this.bot.action(
      new RegExp(`^${HISTORY_CALLBACK_PREFIX}(\\d{4}-\\d{2})$`),
      async (ctx) => {
        const key = getSessionKeyFromContext(ctx);
        const month = parseMonthKey(ctx.match[1]);

        if (!key || !month || isAfter(startOfMonth(month), new Date())) {
          await ctx.answerCbQuery("This month is not available");
          return;
        }

        await ctx.answerCbQuery();

        const { text, keyboard } = await this.buildView(ctx, key, month);

        // A plain message can be edited in place; a report document cannot.
        if (ctx.callbackQuery.message && "text" in ctx.callbackQuery.message) {
          await ctx.editMessageText(text, keyboard);
        } else {
          await ctx.reply(text, keyboard);
        }
      },
    );

    this.bot.action(
      new RegExp(`^${HISTORY_EXPORT_CALLBACK_PREFIX}(\\d{4}-\\d{2})$`),
      async (ctx) => {
        const key = getSessionKeyFromContext(ctx);
        const month = parseMonthKey(ctx.match[1]);

        if (!key || !month || isAfter(startOfMonth(month), new Date())) {
          await ctx.answerCbQuery("This month is not available");
          return;
        }

        await ctx.answerCbQuery("Preparing report...");
        await sendMonthlyReport(ctx, key, month);
      },
    );
  }
}
