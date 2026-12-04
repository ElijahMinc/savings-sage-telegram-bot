import { Telegraf } from "telegraf";
import * as emoji from "node-emoji";
import { Command } from "./command.class";
import { COMMAND_NAMES, SCENES_NAMES } from "@/constants";
import { IBotContext } from "@/types/app-context.interface";
import { getSessionKeyFromContext } from "@/helpers/getSessionKey.helper";
import { formatMoney } from "@/modules/currency";
import {
  buildDeleteConfirmMessage,
  buildRecurringItemMessage,
  buildRecurringListMessage,
  CB_RECURRING,
  MAX_RECURRING_PAYMENTS,
  recurringPaymentService,
} from "@/modules/recurring-payment";
import type { RecurringSceneState } from "@/scenes/recurring-payment.scene";

const ID = "([0-9a-f]{24})";
const GONE_TEXT = "This payment no longer exists. See /recurring.";
const CHARGE_GONE_TEXT = `This record can't be changed here anymore. Use /${COMMAND_NAMES.TRANSACTIONS}.`;

const escapeRegExp = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const action = (prefix: string, suffix = ID) =>
  new RegExp(`^${escapeRegExp(prefix)}${suffix}$`);

type Keyboard = ReturnType<typeof buildRecurringListMessage>["keyboard"];

export class RecurringCommand extends Command {
  constructor(public bot: Telegraf<IBotContext>) {
    super(bot);
  }

  /** Edits the message the button was on; sends a new one if that fails. */
  private async show(
    ctx: IBotContext,
    text: string,
    keyboard?: Keyboard,
  ) {
    if (ctx.callbackQuery) {
      try {
        await ctx.editMessageText(text, keyboard);
        return;
      } catch {
        // Too old to edit, or unchanged: fall through.
      }
    }

    await ctx.reply(text, keyboard);
  }

  private async showList(ctx: IBotContext) {
    const key = getSessionKeyFromContext(ctx);

    if (!key) {
      await ctx.reply("Cannot resolve session key for current chat");
      return;
    }

    const payments = await recurringPaymentService.list(key);
    const monthlyTotal = await recurringPaymentService.getMonthlyTotal(
      payments,
      ctx.session,
    );
    const { text, keyboard } = buildRecurringListMessage({
      payments,
      monthlyTotal,
    });

    await this.show(ctx, text, keyboard);
  }

  private enterScene(ctx: IBotContext, state: RecurringSceneState) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (ctx as any).scene.enter(SCENES_NAMES.RECURRING_SCENE, state);
  }

  handle(): void {
    this.bot.command(COMMAND_NAMES.RECURRING, (ctx) => this.showList(ctx));

    this.bot.action(CB_RECURRING.LIST, async (ctx) => {
      await ctx.answerCbQuery();
      await this.showList(ctx);
    });

    this.bot.action(CB_RECURRING.ADD, async (ctx) => {
      await ctx.answerCbQuery();
      const key = getSessionKeyFromContext(ctx);

      if (!key) {
        return;
      }

      if ((await recurringPaymentService.count(key)) >= MAX_RECURRING_PAYMENTS) {
        await ctx.reply(
          `You already have ${MAX_RECURRING_PAYMENTS} recurring payments. Delete one to add another.`,
        );
        return;
      }

      await this.enterScene(ctx, { mode: "add" });
    });

    this.bot.action(action(CB_RECURRING.ITEM), async (ctx) => {
      await ctx.answerCbQuery();
      const key = getSessionKeyFromContext(ctx);
      const payment = key
        ? await recurringPaymentService.get(key, ctx.match[1])
        : null;

      if (!payment) {
        await this.show(ctx, GONE_TEXT);
        return;
      }

      const { text, keyboard } = buildRecurringItemMessage(payment);
      await this.show(ctx, text, keyboard);
    });

    for (const [prefix, paused] of [
      [CB_RECURRING.PAUSE, true],
      [CB_RECURRING.RESUME, false],
    ] as const) {
      this.bot.action(action(prefix), async (ctx) => {
        await ctx.answerCbQuery(paused ? "Paused" : "Resumed");
        const key = getSessionKeyFromContext(ctx);
        const payment = key
          ? await recurringPaymentService.setPaused(
              key,
              ctx.match[1],
              paused,
              ctx.session,
            )
          : null;

        if (!payment) {
          await this.show(ctx, GONE_TEXT);
          return;
        }

        const { text, keyboard } = buildRecurringItemMessage(payment);
        await this.show(ctx, text, keyboard);
      });
    }

    this.bot.action(
      action(CB_RECURRING.EDIT, `${ID}:(amount|title|category|schedule)`),
      async (ctx) => {
        await ctx.answerCbQuery();
        const key = getSessionKeyFromContext(ctx);
        const payment = key
          ? await recurringPaymentService.get(key, ctx.match[1])
          : null;

        if (!payment) {
          await this.show(ctx, GONE_TEXT);
          return;
        }

        await this.enterScene(ctx, {
          mode: "edit",
          paymentId: payment.id,
          field: ctx.match[2] as "amount" | "title" | "category" | "schedule",
        });
      },
    );

    this.bot.action(action(CB_RECURRING.DELETE), async (ctx) => {
      await ctx.answerCbQuery();
      const key = getSessionKeyFromContext(ctx);
      const payment = key
        ? await recurringPaymentService.get(key, ctx.match[1])
        : null;

      if (!payment) {
        await this.show(ctx, GONE_TEXT);
        return;
      }

      const { text, keyboard } = buildDeleteConfirmMessage(payment);
      await this.show(ctx, text, keyboard);
    });

    this.bot.action(action(CB_RECURRING.DELETE_CONFIRM), async (ctx) => {
      await ctx.answerCbQuery();
      const key = getSessionKeyFromContext(ctx);

      if (!key) {
        return;
      }

      await recurringPaymentService.delete(key, ctx.match[1]);
      await this.showList(ctx);
    });

    // Buttons on the message sent after a payment is recorded.

    this.bot.action(action(CB_RECURRING.CHARGE_OK), async (ctx) => {
      await ctx.answerCbQuery();
      await ctx.editMessageReplyMarkup(undefined).catch(() => undefined);
    });

    this.bot.action(action(CB_RECURRING.CHARGE_SKIP), async (ctx) => {
      await ctx.answerCbQuery();
      const key = getSessionKeyFromContext(ctx);
      const charge = key
        ? await recurringPaymentService.skipCharge(key, ctx.match[1])
        : null;
      const text = charge
        ? `${emoji.get("wastebasket")} ${charge.title}: not recorded this time. It stays scheduled for the next time.`
        : CHARGE_GONE_TEXT;

      await this.show(ctx, text);
    });

    this.bot.action(action(CB_RECURRING.CHARGE_AMOUNT), async (ctx) => {
      await ctx.answerCbQuery();
      const key = getSessionKeyFromContext(ctx);
      const charge = key
        ? await recurringPaymentService.getCharge(key, ctx.match[1])
        : null;

      if (!charge || charge.status !== "recorded") {
        await ctx.reply(CHARGE_GONE_TEXT);
        return;
      }

      await this.enterScene(ctx, {
        mode: "charge_amount",
        chargeId: charge.id,
      });
    });

    this.bot.action(action(CB_RECURRING.CHARGE_KEEP_AMOUNT), async (ctx) => {
      await ctx.answerCbQuery();
      const key = getSessionKeyFromContext(ctx);
      const payment = key
        ? await recurringPaymentService.applyChargeAmountToPayment(
            key,
            ctx.match[1],
            ctx.session,
          )
        : null;
      const text = payment
        ? `${emoji.get("white_check_mark")} ${payment.title} is now ${formatMoney(payment.amount, payment.currency)} from the next time on.`
        : GONE_TEXT;

      await ctx.editMessageReplyMarkup(undefined).catch(() => undefined);
      await ctx.reply(text);
    });

    // A phone payment that matched a recurring one recorded the same day.

    this.bot.action(
      action(CB_RECURRING.DUPLICATE_DELETE, "(\\d+)"),
      async (ctx) => {
        await ctx.answerCbQuery();
        const key = getSessionKeyFromContext(ctx);
        const deleted = key
          ? await recurringPaymentService.deletePhoneDuplicate(
              key,
              Number(ctx.match[1]),
            )
          : false;

        await this.show(
          ctx,
          deleted
            ? `${emoji.get("wastebasket")} Removed the phone payment. The recurring one stays.`
            : CHARGE_GONE_TEXT,
        );
      },
    );

    this.bot.action(CB_RECURRING.DUPLICATE_KEEP, async (ctx) => {
      await ctx.answerCbQuery();
      await this.show(ctx, "Kept both.");
    });
  }
}
