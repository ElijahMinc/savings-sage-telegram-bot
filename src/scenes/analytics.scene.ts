import { Markup, Scenes } from "telegraf";
import { format, subMonths } from "date-fns";
import { SCENES_NAMES } from "@/constants";
import { SceneContexts } from "@/types/app-context.interface";
import { Scenario } from "./scene.class";
import { getSessionKeyFromContext } from "@/helpers/getSessionKey.helper";
import { parseMonthInput } from "@/helpers/parseMonthInput.helper";
import { sendMonthlyReport } from "@/helpers/sendMonthlyReport.helper";
import { parseMonthKey, toMonthKey } from "@/modules/month-summary";

const MONTH_ACTION_PREFIX = "analytics_month:";
const CANCEL_ACTION = "ANALYTICS_CANCEL";
const MONTHS_IN_PICKER = 6;

const buildMonthPicker = (now: Date) => {
  const months = Array.from({ length: MONTHS_IN_PICKER }, (_, index) =>
    subMonths(now, index),
  );
  const rows = [];

  for (let i = 0; i < months.length; i += 3) {
    rows.push(
      months
        .slice(i, i + 3)
        .map((month) =>
          Markup.button.callback(
            format(month, "LLL yyyy"),
            `${MONTH_ACTION_PREFIX}${toMonthKey(month)}`,
          ),
        ),
    );
  }

  rows.push([Markup.button.callback("Cancel", CANCEL_ACTION)]);
  return Markup.inlineKeyboard(rows);
};

/** /analytic -> bot asks for the month -> user picks or types it. */
export class AnalyticsScene extends Scenario {
  scene: Scenes.BaseScene<SceneContexts<"InputScene">> = new Scenes.BaseScene(
    SCENES_NAMES.ANALYTICS_SCENE,
  );

  private async sendReport(ctx: SceneContexts<"InputScene">, month: Date) {
    const key = getSessionKeyFromContext(ctx);

    if (!key) {
      await ctx.reply("Cannot resolve session key for current chat");
      return;
    }

    await ctx.scene.leave();
    await sendMonthlyReport(ctx, key, month);
  }

  handle() {
    this.scene.enter(async (ctx) => {
      await ctx.reply(
        "Which month do you need the report for? Pick one below or type it, for example: 11 or 2026-11.",
        buildMonthPicker(new Date()),
      );
    });

    this.scene.action(CANCEL_ACTION, async (ctx) => {
      await ctx.answerCbQuery();
      await ctx.scene.leave();
      await ctx.reply("Report cancelled.");
    });

    this.scene.action(
      new RegExp(`^${MONTH_ACTION_PREFIX}(\\d{4}-\\d{2})$`),
      async (ctx) => {
        const month = parseMonthKey(ctx.match[1]);

        if (!month) {
          await ctx.answerCbQuery("This month is not available");
          return;
        }

        await ctx.answerCbQuery("Preparing report...");
        await this.sendReport(ctx, month);
      },
    );

    this.scene.on("text", async (ctx, next) => {
      const text = ctx.message.text;

      if (text.startsWith("/")) {
        await ctx.scene.leave();
        return next();
      }

      const month = parseMonthInput(text);

      if (!month) {
        await ctx.reply(
          "I could not read that month. Type it like 11, 11.2026 or 2026-11 (future months are not available), or pick one below.",
          buildMonthPicker(new Date()),
        );
        return;
      }

      await this.sendReport(ctx, month);
    });
  }
}
