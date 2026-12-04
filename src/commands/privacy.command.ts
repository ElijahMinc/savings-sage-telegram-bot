import { Markup, Telegraf } from "telegraf";
import * as emoji from "node-emoji";
import { format } from "date-fns";
import { Command } from "./command.class";
import { COMMAND_NAMES } from "@/constants";
import { IBotContext } from "@/types/app-context.interface";
import { userDataService } from "@/modules/user-data/user-data.service";
import { buildUserDataWorkbook } from "@/modules/user-data/user-data.workbook";

const CB_DELETE_CONFIRM = "privacy_delete_yes:";
const CB_DELETE_CANCEL = "privacy_delete_no";

export const PRIVACY_POLICY_MESSAGE = `${emoji.get("lock")} <b>Privacy policy</b>

<b>What the bot stores</b>
• Your transactions: amount, currency, category and date. For amounts in another currency, also the paid amount and the exchange rate.
• Your settings: savings goal, category budgets, main and travel currency, reminders, and your timezone. If you send your location, only the timezone is kept, never the coordinates.
• Recurring payments (/${COMMAND_NAMES.RECURRING}): name, amount, category and schedule, encrypted like your transactions.
• Automatic payments (/${COMMAND_NAMES.CONNECT}): the merchant name and the category you picked for it. Your personal link is kept only as a hash, and imported payment records used to skip repeats are deleted after 7 days.
• Your Telegram user id and chat id, to know whose data it is.

<b>What it never stores</b>
• Card numbers or any other card data. The import link accepts only an amount and a merchant name and rejects anything else.
• Your name, phone number or contacts.
• The text of your messages in server logs.

<b>How it is protected</b>
Amounts, categories, merchant names, savings goals, budgets and settings are encrypted in the database (AES-256-GCM). The key is kept separately from the database.

<b>Who else sees it</b>
Nobody. Your data is not sold or shared. Messages pass through Telegram, the database and the bot run on hosting providers, and exchange rates are fetched by currency code and date only, without any of your data.

<b>Your control</b>
• /${COMMAND_NAMES.EXPORT}: download everything stored about you as an Excel file.
• /${COMMAND_NAMES.DELETE_MY_DATA}: delete everything stored about you, at once and for good.`;

const getContactLine = () => {
  const contact = process.env.PRIVACY_CONTACT?.trim();
  return contact ? `\n\nQuestions: ${contact}` : "";
};

const PRIVATE_CHAT_ONLY = `${emoji.get("lock")} Open a private chat with the bot for this: your data must not be posted to a group.`;

export class PrivacyCommand extends Command {
  constructor(public bot: Telegraf<IBotContext>) {
    super(bot);
  }

  handle(): void {
    this.bot.command(COMMAND_NAMES.PRIVACY, async (ctx) => {
      await ctx.replyWithHTML(`${PRIVACY_POLICY_MESSAGE}${getContactLine()}`);
    });

    this.bot.command(COMMAND_NAMES.EXPORT, async (ctx) => {
      if (ctx.chat.type !== "private") {
        await ctx.reply(PRIVATE_CHAT_ONLY);
        return;
      }

      await ctx.sendChatAction("upload_document").catch(() => undefined);
      const data = await userDataService.collect(ctx.from.id);
      const hasData =
        data.transactions.length > 0 ||
        data.sessions.length > 0 ||
        data.reminders.length > 0 ||
        data.phoneLinks.length > 0 ||
        data.merchantCategories.length > 0 ||
        (data.recurringPayments?.length ?? 0) > 0;

      if (!hasData) {
        await ctx.reply("The bot has no data about you.");
        return;
      }

      await ctx.replyWithDocument(
        {
          source: buildUserDataWorkbook(data),
          filename: `savings-sage-export-${format(new Date(), "yyyy-MM-dd")}.xlsx`,
        },
        {
          caption: `${emoji.get("package")} Everything the bot stores about you: ${data.transactions.length} transactions, settings, reminders and phone import data.`,
        },
      );
    });

    this.bot.command(COMMAND_NAMES.DELETE_MY_DATA, async (ctx) => {
      if (ctx.chat.type !== "private") {
        await ctx.reply(PRIVATE_CHAT_ONLY);
        return;
      }

      await ctx.reply(
        `${emoji.get("warning")} Delete all your data?

This removes every transaction, your savings goal, currencies, reminders, recurring payments and the phone link, in all chats where you used the bot. It cannot be undone.

Want a copy first? Send /${COMMAND_NAMES.EXPORT}.`,
        Markup.inlineKeyboard([
          [
            Markup.button.callback(
              `${emoji.get("wastebasket")} Yes, delete everything`,
              `${CB_DELETE_CONFIRM}${ctx.from.id}`,
            ),
          ],
          [Markup.button.callback("Cancel", CB_DELETE_CANCEL)],
        ]),
      );
    });

    this.bot.action(CB_DELETE_CANCEL, async (ctx) => {
      await ctx.answerCbQuery();
      const text = "Nothing was deleted.";
      await ctx.editMessageText(text).catch(() => ctx.reply(text));
    });

    this.bot.action(new RegExp(`^${CB_DELETE_CONFIRM}(\\d+)$`), async (ctx) => {
      // Only the person who asked can confirm, and only for themselves.
      if (Number(ctx.match[1]) !== ctx.from.id) {
        await ctx.answerCbQuery("This button is not for you.");
        return;
      }

      await ctx.answerCbQuery();
      const result = await userDataService.deleteAll(ctx.from.id);

      // Stop the session middleware from saving this chat's session again.
      ctx.session = null as unknown as IBotContext["session"];

      const text = `${emoji.get("white_check_mark")} Done. Deleted ${result.transactions} transactions, your settings, ${result.reminders} reminders${result.recurringPayments ? `, ${result.recurringPayments} recurring payments` : ""}${result.phoneLinks ? " and the phone link (it no longer works)" : ""}.

The bot keeps nothing about you now. Send any amount or /${COMMAND_NAMES.START} to start again.`;

      await ctx.editMessageText(text).catch(() => ctx.reply(text));
    });
  }
}
