import { Telegraf } from "telegraf";
import { IBotContext } from "@/types/app-context.interface";
import { Command } from "./command.class";
import { COMMAND_NAMES, SCENES_NAMES } from "@/constants";
import { getSessionKeyFromContext } from "@/helpers/getSessionKey.helper";
import { sendMonthlyReport } from "@/helpers/sendMonthlyReport.helper";
import { parseMonthInput } from "@/helpers/parseMonthInput.helper";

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

      // Two-step flow: /analytic, then the bot asks for the month.
      if (!rawMonth) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await (ctx as any).scene.enter(SCENES_NAMES.ANALYTICS_SCENE);
        return;
      }

      // Shortcut: /analytic 2026-11 still works.
      const month = parseMonthInput(rawMonth);

      if (!month) {
        await ctx.reply(
          `Invalid month. Send /${COMMAND_NAMES.ANALYTICS} and pick the month.`,
        );
        return;
      }

      await sendMonthlyReport(ctx, key, month);
    });
  }
}
