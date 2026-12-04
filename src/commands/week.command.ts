import { Telegraf } from "telegraf";
import { IBotContext } from "@/types/app-context.interface";
import { Command } from "./command.class";
import { COMMAND_NAMES } from "@/constants";
import { getSessionKeyFromContext } from "@/helpers/getSessionKey.helper";
import { weeklySummaryService } from "@/modules/weekly-summary";

/** /week: the Sunday weekly summary, right now. */
export class WeekCommand extends Command {
  constructor(public bot: Telegraf<IBotContext>) {
    super(bot);
  }

  handle(): void {
    this.bot.command(COMMAND_NAMES.WEEK, async (ctx) => {
      const key = getSessionKeyFromContext(ctx);

      if (!key) {
        await ctx.reply("Cannot resolve session key for current chat");
        return;
      }

      const text = await weeklySummaryService.buildMessage(key, ctx.session);

      await ctx.reply(
        text ??
          "Nothing to sum up yet: no expenses in the last two weeks and no income this month.",
      );
    });
  }
}
