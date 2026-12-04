import { Markup, Scenes } from "telegraf";
import * as emoji from "node-emoji";
import { DEFAULT_EXPENSE_CATEGORIES, SCENES_NAMES } from "@/constants";
import { Scenario } from "./scene.class";
import { SceneContexts } from "@/types/app-context.interface";
import {
  IRecurringPaymentDefinition,
  IRecurringSchedule,
  RecurringFrequency,
} from "@/db/schema/recurring-payment.schema";
import { getSessionKeyFromContext } from "@/helpers/getSessionKey.helper";
import {
  getTopCategoriesByUsage,
  mergeCategories,
  sanitizeCategory,
} from "@/helpers/categoryOptions.helper";
import { transactionService } from "@/modules/transaction";
import {
  formatMoney,
  formatRecordMoney,
  getBaseCurrency,
  parseMoneyInput,
} from "@/modules/currency";
import {
  buildRecurringItemMessage,
  CB_RECURRING,
  describeSchedule,
  formatDueDate,
  MAX_RECURRING_PAYMENTS,
  parseDayMonth,
  parseDayOfMonth,
  recurringPaymentService,
  RecurringEditField,
  WEEKDAY_NAMES,
} from "@/modules/recurring-payment";

type Step =
  | "title"
  | "amount"
  | "category"
  | "custom_category"
  | "frequency"
  | "month_day"
  | "weekday"
  | "year_day";

/** What the scene is entered with (see RecurringCommand). */
export type RecurringSceneState =
  | { mode: "add" }
  | { mode: "edit"; paymentId: string; field: RecurringEditField }
  | { mode: "charge_amount"; chargeId: string };

type State = RecurringSceneState & {
  step?: Step;
  draft?: Partial<IRecurringPaymentDefinition>;
  categories?: string[];
};

type Ctx = SceneContexts<"InputScene">;

const CB = {
  CANCEL: "rc_s_cancel",
  CATEGORY: "rc_s_cat:",
  CUSTOM_CATEGORY: "rc_s_catcustom",
  FREQUENCY: "rc_s_freq:",
  WEEKDAY: "rc_s_wd:",
};

const MAX_TITLE_LENGTH = 40;
const MAX_CATEGORY_OPTIONS = 9;

const cancelKeyboard = Markup.inlineKeyboard([
  [Markup.button.callback("Cancel", CB.CANCEL)],
]);

export class RecurringPaymentScene extends Scenario {
  scene: Scenes.BaseScene<Ctx> = new Scenes.BaseScene(
    SCENES_NAMES.RECURRING_SCENE,
  );

  private getState(ctx: Ctx) {
    return ctx.scene.state as State;
  }

  private async ask(ctx: Ctx, step: Step) {
    const state = this.getState(ctx);
    state.step = step;

    switch (step) {
      case "title":
        await ctx.reply(
          "What is it called? For example: Rent, Netflix, Gym.",
          cancelKeyboard,
        );
        return;
      case "amount":
        await ctx.reply(
          state.mode === "charge_amount"
            ? "How much was it this time? Send the amount, like 13.49."
            : `How much is it? For example: 800, 12.99, or 12.99 usd. Without a currency it's ${getBaseCurrency(ctx.session)}.`,
          cancelKeyboard,
        );
        return;
      case "category": {
        const key = getSessionKeyFromContext(ctx);
        const expenses = key
          ? await transactionService.getExpensesByKey(key)
          : [];
        const categories = mergeCategories(
          getTopCategoriesByUsage(expenses, 5),
          DEFAULT_EXPENSE_CATEGORIES,
        ).slice(0, MAX_CATEGORY_OPTIONS);
        state.categories = categories;

        const rows = [];
        for (let i = 0; i < categories.length; i += 3) {
          rows.push(
            categories
              .slice(i, i + 3)
              .map((category, offset) =>
                Markup.button.callback(
                  category,
                  `${CB.CATEGORY}${i + offset}`,
                ),
              ),
          );
        }
        rows.push([
          Markup.button.callback("Custom...", CB.CUSTOM_CATEGORY),
          Markup.button.callback("Cancel", CB.CANCEL),
        ]);

        await ctx.reply("Which category?", Markup.inlineKeyboard(rows));
        return;
      }
      case "custom_category":
        await ctx.reply("Type the category name.", cancelKeyboard);
        return;
      case "frequency":
        await ctx.reply(
          "How often is it paid?",
          Markup.inlineKeyboard([
            [
              Markup.button.callback("Monthly", `${CB.FREQUENCY}monthly`),
              Markup.button.callback("Weekly", `${CB.FREQUENCY}weekly`),
              Markup.button.callback("Yearly", `${CB.FREQUENCY}yearly`),
            ],
            [Markup.button.callback("Cancel", CB.CANCEL)],
          ]),
        );
        return;
      case "month_day":
        await ctx.reply(
          "On which day of the month? Send a number from 1 to 31. If a month is shorter, it's recorded on its last day.",
          cancelKeyboard,
        );
        return;
      case "weekday":
        await ctx.reply(
          "On which day of the week?",
          Markup.inlineKeyboard([
            WEEKDAY_NAMES.slice(0, 4).map((name, index) =>
              Markup.button.callback(name.slice(0, 3), `${CB.WEEKDAY}${index + 1}`),
            ),
            [
              ...WEEKDAY_NAMES.slice(4).map((name, index) =>
                Markup.button.callback(
                  name.slice(0, 3),
                  `${CB.WEEKDAY}${index + 5}`,
                ),
              ),
              Markup.button.callback("Cancel", CB.CANCEL),
            ],
          ]),
        );
        return;
      case "year_day":
        await ctx.reply(
          "On which date? Send day and month, like 15.03.",
          cancelKeyboard,
        );
        return;
    }
  }

  private firstStepForEdit(field: RecurringEditField): Step {
    switch (field) {
      case "amount":
        return "amount";
      case "title":
        return "title";
      case "category":
        return "category";
      case "schedule":
      default:
        return "frequency";
    }
  }

  /** Moves on after a value was taken; saves when the flow is complete. */
  private async next(ctx: Ctx, completed: Step) {
    const state = this.getState(ctx);

    if (state.mode === "charge_amount") {
      await this.saveChargeAmount(ctx);
      return;
    }

    if (state.mode === "edit") {
      if (completed === "frequency") {
        return;
      }
      await this.saveEdit(ctx);
      return;
    }

    const order: Step[] = ["title", "amount", "category", "frequency"];
    const nextStep =
      completed === "custom_category"
        ? "frequency"
        : order[order.indexOf(completed) + 1];

    if (nextStep && completed !== "frequency") {
      await this.ask(ctx, nextStep);
      return;
    }

    if (state.draft?.schedule) {
      await this.saveNew(ctx);
    }
  }

  private async setSchedule(ctx: Ctx, schedule: IRecurringSchedule) {
    const state = this.getState(ctx);
    state.draft = { ...state.draft, schedule };

    if (state.mode === "edit") {
      await this.saveEdit(ctx);
      return;
    }

    await this.saveNew(ctx);
  }

  private timezoneNote(ctx: Ctx) {
    return ctx.session.timezone
      ? ""
      : "\nTimes use UTC. Share your location in /remind to use your own timezone.";
  }

  private async saveNew(ctx: Ctx) {
    const key = getSessionKeyFromContext(ctx);
    const { draft } = this.getState(ctx);

    if (
      !key ||
      !ctx.chat ||
      !draft?.title ||
      draft.amount == null ||
      !draft.currency ||
      !draft.category ||
      !draft.schedule
    ) {
      await ctx.scene.leave();
      await ctx.reply("Something went missing. Please start again: /recurring");
      return;
    }

    if ((await recurringPaymentService.count(key)) >= MAX_RECURRING_PAYMENTS) {
      await ctx.scene.leave();
      await ctx.reply(
        `You already have ${MAX_RECURRING_PAYMENTS} recurring payments. Delete one to add another.`,
      );
      return;
    }

    const payment = await recurringPaymentService.create(
      key,
      ctx.chat.id,
      draft as IRecurringPaymentDefinition,
      ctx.session,
    );

    await ctx.scene.leave();
    await ctx.reply(
      `${emoji.get("white_check_mark")} Added: ${payment.title} — ${formatMoney(payment.amount, payment.currency)}, ${describeSchedule(payment.schedule)}, #${payment.category}.

First record: ${formatDueDate(payment.nextDueDate)}, at 9:00. You'll get a message with buttons to change the amount or skip it that time.${this.timezoneNote(ctx)}`,
      Markup.inlineKeyboard([
        [Markup.button.callback("All recurring payments", CB_RECURRING.LIST)],
      ]),
    );
  }

  private async saveEdit(ctx: Ctx) {
    const state = this.getState(ctx);
    const key = getSessionKeyFromContext(ctx);

    if (state.mode !== "edit" || !key || !state.draft) {
      await ctx.scene.leave();
      return;
    }

    const payment = await recurringPaymentService.update(
      key,
      state.paymentId,
      state.draft,
      ctx.session,
    );

    await ctx.scene.leave();

    if (!payment) {
      await ctx.reply("This payment no longer exists. See /recurring.");
      return;
    }

    const { text, keyboard } = buildRecurringItemMessage(payment);
    await ctx.reply(`${emoji.get("white_check_mark")} Saved.\n\n${text}`, keyboard);
  }

  private async saveChargeAmount(ctx: Ctx) {
    const state = this.getState(ctx);
    const key = getSessionKeyFromContext(ctx);

    if (state.mode !== "charge_amount" || !key || state.draft?.amount == null) {
      await ctx.scene.leave();
      return;
    }

    const result = await recurringPaymentService.changeChargeAmount(
      key,
      state.chargeId,
      state.draft.amount,
    );

    await ctx.scene.leave();

    if (!result) {
      await ctx.reply(
        "This record can't be changed here anymore. Use /transactions.",
      );
      return;
    }

    const payment = await recurringPaymentService.get(
      key,
      result.charge.recurringId,
    );
    const offerNewAmount = payment && payment.amount !== result.charge.amount;

    await ctx.reply(
      `${emoji.get("white_check_mark")} ${result.charge.title} this time: -${formatRecordMoney(result.transaction)}`,
      offerNewAmount
        ? Markup.inlineKeyboard([
            [
              Markup.button.callback(
                `Use ${formatMoney(result.charge.amount, result.charge.currency)} from now on`,
                `${CB_RECURRING.CHARGE_KEEP_AMOUNT}${state.chargeId}`,
              ),
            ],
          ])
        : undefined,
    );
  }

  private async handleText(ctx: Ctx, text: string) {
    const state = this.getState(ctx);
    state.draft = state.draft ?? {};

    switch (state.step) {
      case "title": {
        const title = text.replace(/\s+/g, " ").trim();

        if (!title || title.length > MAX_TITLE_LENGTH) {
          await ctx.reply(
            `Send a name up to ${MAX_TITLE_LENGTH} characters.`,
            cancelKeyboard,
          );
          return;
        }

        state.draft.title = title;
        await this.next(ctx, "title");
        return;
      }
      case "amount": {
        const parsed = parseMoneyInput(text);

        if (!parsed || parsed.rest) {
          await ctx.reply(
            "I couldn't read the amount. Send a number like 800, 12.99 or 12.99 usd.",
            cancelKeyboard,
          );
          return;
        }

        if (state.mode === "charge_amount") {
          state.draft.amount = parsed.amount;
          await this.next(ctx, "amount");
          return;
        }

        state.draft.amount = parsed.amount;
        state.draft.currency = parsed.currency ?? getBaseCurrency(ctx.session);
        await this.next(ctx, "amount");
        return;
      }
      case "custom_category": {
        const category = sanitizeCategory(text);

        if (!category) {
          await ctx.reply("Category can't be empty.", cancelKeyboard);
          return;
        }

        state.draft.category = category;
        await this.next(ctx, "custom_category");
        return;
      }
      case "month_day": {
        const day = parseDayOfMonth(text);

        if (day == null) {
          await ctx.reply("Send a number from 1 to 31.", cancelKeyboard);
          return;
        }

        await this.setSchedule(ctx, { frequency: "monthly", day });
        return;
      }
      case "year_day": {
        const schedule = parseDayMonth(text);

        if (!schedule) {
          await ctx.reply(
            "Send day and month, like 15.03.",
            cancelKeyboard,
          );
          return;
        }

        await this.setSchedule(ctx, schedule);
        return;
      }
      default:
        await ctx.reply("Use the buttons above, or press Cancel.", cancelKeyboard);
    }
  }

  handle() {
    this.scene.enter(async (ctx) => {
      const state = this.getState(ctx);
      state.draft = {};

      switch (state.mode) {
        case "edit":
          await this.ask(ctx, this.firstStepForEdit(state.field));
          return;
        case "charge_amount":
          await this.ask(ctx, "amount");
          return;
        case "add":
        default:
          await this.ask(ctx, "title");
      }
    });

    this.scene.action(CB.CANCEL, async (ctx) => {
      await ctx.answerCbQuery();
      await ctx.scene.leave();
      await ctx.reply("Cancelled. Nothing was changed.");
    });

    this.scene.action(new RegExp(`^${CB.CATEGORY}(\\d+)$`), async (ctx) => {
      await ctx.answerCbQuery();
      const state = this.getState(ctx);
      const category = state.categories?.[Number(ctx.match[1])];

      if (state.step !== "category" || !category) {
        return;
      }

      state.draft = { ...state.draft, category };
      await this.next(ctx, "category");
    });

    this.scene.action(CB.CUSTOM_CATEGORY, async (ctx) => {
      await ctx.answerCbQuery();

      if (this.getState(ctx).step !== "category") {
        return;
      }

      await this.ask(ctx, "custom_category");
    });

    this.scene.action(
      new RegExp(`^${CB.FREQUENCY}(monthly|weekly|yearly)$`),
      async (ctx) => {
        await ctx.answerCbQuery();

        if (this.getState(ctx).step !== "frequency") {
          return;
        }

        const frequency = ctx.match[1] as RecurringFrequency;
        await this.ask(
          ctx,
          frequency === "weekly"
            ? "weekday"
            : frequency === "yearly"
              ? "year_day"
              : "month_day",
        );
      },
    );

    this.scene.action(new RegExp(`^${CB.WEEKDAY}([1-7])$`), async (ctx) => {
      await ctx.answerCbQuery();

      if (this.getState(ctx).step !== "weekday") {
        return;
      }

      await this.setSchedule(ctx, {
        frequency: "weekly",
        day: Number(ctx.match[1]),
      });
    });

    this.scene.on("text", async (ctx, next) => {
      const text = ctx.message.text;

      // A command ends the flow and runs as usual.
      if (text.startsWith("/")) {
        await ctx.scene.leave();
        return next();
      }

      await this.handleText(ctx, text);
    });
  }
}
