import { Markup, Scenes } from "telegraf";
import { SCENES_NAMES } from "@/constants";
import { SceneContexts } from "@/types/app-context.interface";
import { Scenario } from "./scene.class";
import { formatAmount } from "@/helpers/money.helper";
import { getSessionKeyFromContext } from "@/helpers/getSessionKey.helper";
import { getBaseCurrency } from "@/modules/currency";
import {
  SAVINGS_GOAL_INVALID_MESSAGE,
  applySavingsGoalInput,
  replySavingsGoalStatus,
} from "@/commands/limit.command";

const CANCEL_ACTION = "SAVINGS_GOAL_CANCEL";
const REMOVE_ACTION = "SAVINGS_GOAL_REMOVE";

/** /savings_goal -> bot asks for the amount -> user sends it. */
export class SavingsGoalScene extends Scenario {
  scene: Scenes.BaseScene<SceneContexts<"InputScene">> = new Scenes.BaseScene(
    SCENES_NAMES.SAVINGS_GOAL_SCENE,
  );

  handle() {
    this.scene.enter(async (ctx) => {
      const currentGoal = ctx.session.monthlySavingsGoal;
      const currentLine =
        currentGoal != null
          ? `Current monthly savings goal: ${formatAmount(currentGoal)} ${getBaseCurrency(ctx.session)}.\n\n`
          : "";
      const buttons = [Markup.button.callback("Cancel", CANCEL_ACTION)];

      if (currentGoal != null) {
        buttons.unshift(Markup.button.callback("Remove goal", REMOVE_ACTION));
      }

      await ctx.reply(
        `${currentLine}Enter your monthly savings goal, for example: 500 or 450,50.`,
        Markup.inlineKeyboard([buttons]),
      );
    });

    this.scene.action(CANCEL_ACTION, async (ctx) => {
      await ctx.answerCbQuery();
      await ctx.scene.leave();
      await ctx.reply("Savings goal was not changed.");
    });

    this.scene.action(REMOVE_ACTION, async (ctx) => {
      await ctx.answerCbQuery();
      applySavingsGoalInput(ctx, "off");
      await ctx.scene.leave();
      await ctx.reply("Monthly savings goal has been removed.");
    });

    this.scene.on("text", async (ctx, next) => {
      const text = ctx.message.text;

      // Another command: leave the input flow and let it run.
      if (text.startsWith("/")) {
        await ctx.scene.leave();
        return next();
      }

      const key = getSessionKeyFromContext(ctx);

      if (!key) {
        await ctx.reply("Cannot resolve session key for current chat");
        return;
      }

      const result = applySavingsGoalInput(ctx, text);

      if (result === "invalid") {
        await ctx.reply(
          SAVINGS_GOAL_INVALID_MESSAGE,
          Markup.inlineKeyboard([
            Markup.button.callback("Cancel", CANCEL_ACTION),
          ]),
        );
        return;
      }

      await ctx.scene.leave();

      if (result === "removed") {
        await ctx.reply("Monthly savings goal has been removed.");
        return;
      }

      await replySavingsGoalStatus(ctx, key);
    });
  }
}
