import { Telegraf } from "telegraf";
import { IBotContext } from "@/types/app-context.interface";
import { Command } from "./command.class";
import { COMMAND_NAMES } from "@/constants";
import { getSessionKeyFromContext } from "@/helpers/getSessionKey.helper";
import { sendMonthlyReport } from "@/helpers/sendMonthlyReport.helper";
import { parseMonthKey } from "@/modules/month-summary";
import { isAfter, startOfMonth } from "date-fns";

export class XLMXCommand extends Command {
  constructor(public bot: Telegraf<IBotContext>) {
    super(bot);
  }

  handle(): void {
    this.bot.command(COMMAND_NAMES.ANALYTICS, async (ctx) => {
      const key = getSessionKeyFromContext(ctx);

      if (!key) {
        await ctx.reply("Cannot resolve session key for current chat");
        return;
      }

      const rawMonth = ctx.message.text.split(" ").slice(1).join(" ").trim();
      let month = new Date();

      if (rawMonth) {
        const parsed = parseMonthKey(rawMonth);

        if (!parsed || isAfter(startOfMonth(parsed), new Date())) {
          await ctx.reply(
            `Invalid month. Use /${COMMAND_NAMES.ANALYTICS} or /${COMMAND_NAMES.ANALYTICS} YYYY-MM (example: /${COMMAND_NAMES.ANALYTICS} 2026-11).`,
          );
          return;
        }

        month = parsed;
      }

      await sendMonthlyReport(ctx, key, month);
    });
  }
}
