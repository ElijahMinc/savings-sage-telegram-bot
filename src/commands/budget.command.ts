import { Telegraf } from "telegraf";
import * as emoji from "node-emoji";
import { IBotContext } from "@/types/app-context.interface";
import { Command } from "./command.class";
import { COMMAND_NAMES } from "@/constants";
import { parseAmount } from "@/helpers/money.helper";
import { getSessionKeyFromContext } from "@/helpers/getSessionKey.helper";
import { formatMoney, getBaseCurrency } from "@/modules/currency";
import {
  BUDGET_WARNING_PERCENT,
  categoryBudgetService,
  parseBudgetCommandInput,
  removeCategoryBudget,
  upsertCategoryBudget,
} from "@/modules/category-budget";

const BUDGET_HELP = `Set a monthly limit for a category:
/${COMMAND_NAMES.BUDGET} Cafe 150
Remove it:
/${COMMAND_NAMES.BUDGET} Cafe off

I'll warn you when ${BUDGET_WARNING_PERCENT}% of a budget is spent and again when it is exceeded, including payments recorded from your phone.`;

const categoryLabel = (category: string) =>
  category.startsWith("#") ? category : `#${category}`;

export class BudgetCommand extends Command {
  constructor(public bot: Telegraf<IBotContext>) {
    super(bot);
  }

  private async replyOverview(ctx: IBotContext, key: string, prefix = "") {
    const lines = await categoryBudgetService.getStatusLines(key, ctx.session);
    const head = prefix ? `${prefix}\n\n` : "";

    if (!lines.length) {
      await ctx.reply(`${head}No category budgets yet.\n\n${BUDGET_HELP}`);
      return;
    }

    await ctx.reply(
      `${head}${emoji.get("dart")} Budgets this month:\n${lines.join("\n")}\n\n${BUDGET_HELP}`,
    );
  }

  handle(): void {
    this.bot.command(COMMAND_NAMES.BUDGET, async (ctx) => {
      const key = getSessionKeyFromContext(ctx);

      if (!key) {
        await ctx.reply("Cannot resolve session key for current chat");
        return;
      }

      const input = parseBudgetCommandInput(
        ctx.message.text.split(" ").slice(1).join(" "),
      );

      if (input.action === "show") {
        await this.replyOverview(ctx, key);
        return;
      }

      if (input.action === "invalid") {
        await ctx.reply(`Couldn't read that.\n\n${BUDGET_HELP}`);
        return;
      }

      if (input.action === "remove") {
        const { budgets, removed } = removeCategoryBudget(
          ctx.session.categoryBudgets,
          input.category,
        );

        if (!removed) {
          await ctx.reply(
            `There is no budget for ${categoryLabel(input.category)}.`,
          );
          return;
        }

        ctx.session.categoryBudgets = budgets.length ? budgets : undefined;
        await categoryBudgetService.resetAlerts(key, removed.category);
        await this.replyOverview(
          ctx,
          key,
          `Budget for ${categoryLabel(removed.category)} removed.`,
        );
        return;
      }

      const limit = parseAmount(input.amountText);

      if (limit == null || limit <= 0) {
        await ctx.reply(
          `Enter a positive amount, for example: /${COMMAND_NAMES.BUDGET} Cafe 150 or 150,50.`,
        );
        return;
      }

      ctx.session.categoryBudgets = upsertCategoryBudget(
        ctx.session.categoryBudgets,
        { category: input.category, limit },
      );
      await categoryBudgetService.resetAlerts(key, input.category);
      await this.replyOverview(
        ctx,
        key,
        `${emoji.get("white_check_mark")} Budget for ${categoryLabel(
          input.category,
        )}: ${formatMoney(limit, getBaseCurrency(ctx.session))} a month.`,
      );
    });
  }
}
