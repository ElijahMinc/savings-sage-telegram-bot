import { Markup, Telegraf } from "telegraf";
import * as emoji from "node-emoji";
import { Command } from "./command.class";
import { COMMAND_NAMES } from "@/constants";
import { IBotContext } from "@/types/app-context.interface";
import { getSessionKeyFromContext } from "@/helpers/getSessionKey.helper";
import { paymentIngestService } from "@/modules/payment-ingest/payment-ingest.service";
import { getDailyLimitStatusSafely } from "@/modules/daily-limit";
import { PHONE_AMOUNT_REGEX } from "@/modules/payment-ingest/payment.parser";
import {
  CB_INGEST_CATEGORY,
  CB_INGEST_DELETE,
} from "@/modules/payment-ingest/payment-ingest.messages";

const CB_NEW_LINK = "ing_new_link";
const CB_DISCONNECT = "ing_disconnect";
const CB_GUIDE_IPHONE = "ing_guide_ios";
const CB_GUIDE_ANDROID = "ing_guide_android";
const CB_GUIDE_IN_APP = "ing_guide_in_app";

export const getIngestPublicUrl = () =>
  process.env.INGEST_PUBLIC_URL?.trim().replace(/\/+$/, "") || null;

const buildLink = (baseUrl: string, token: string) =>
  `${baseUrl}/api/ingest/${token}`;

export const IPHONE_GUIDE = `${emoji.get("iphone")} <b>iPhone: Apple Pay payments</b>

1. Open <b>Shortcuts</b> → <b>Automation</b> → <b>+</b> → <b>Wallet</b> (called <b>Transaction</b> before iOS 26).
2. Choose your cards and select <b>Run Immediately</b>. Then <b>Next</b> → <b>New Blank Automation</b>.
3. Add the action <b>Get Contents of URL</b> and paste your link from /connect as the URL.
4. Tap the arrow next to it: <b>Method</b> POST, <b>Request Body</b> JSON, then add two Text fields:
   • <code>amount</code> → Shortcut Input › <b>Amount</b>
   • <code>merchant</code> → Shortcut Input › <b>Merchant</b>
   Don't add the card: the bot never uses or stores card data.
5. Done. Pay with Apple Pay and the payment appears here within seconds.

Only taps with iPhone or Apple Watch are caught. Payments inside apps (taxi, delivery, subscriptions) charge your saved card without Wallet: see "In-app payments" in /connect.`;

export const IN_APP_GUIDE = `${emoji.get("taxi")} <b>iPhone: payments inside apps (Bolt, Uber, Glovo…)</b>

These apps charge your saved card in the background, so the Wallet automation never runs. Your iPhone can still catch them from the <b>email receipt</b> or your <b>bank's SMS</b>. The amount is cut out on the phone: the email or SMS text and card details never leave it.

1. <b>Shortcuts</b> → <b>Automation</b> → <b>+</b>:
   • <b>Email</b>: Sender is the app's receipt address (for Bolt, the address its receipts come from). Needs the account in Apple Mail.
   • or <b>Message</b>: Message Contains a word your bank's charge SMS always has, for example its name.
   Select <b>Run Immediately</b> → <b>New Blank Automation</b>.
2. Add <b>Match Text</b>: text = Shortcut Input, pattern:
<code>${PHONE_AMOUNT_REGEX}</code>
3. Add <b>Get Item from List</b> → <b>First Item</b> (of the matches).
4. Add <b>Get Contents of URL</b> with your link from /connect: <b>Method</b> POST, <b>Request Body</b> JSON:
   • <code>amount</code> → the item from step 3
   • <code>merchant</code> → type it, e.g. <code>Bolt</code> (for bank SMS, leave it out)
5. Done. Pick a category once and the bot remembers it for that merchant.

Don't use bank SMS together with the Wallet automation for the same card, or tap payments are recorded twice.`;

export const ANDROID_GUIDE = `${emoji.get("robot")} <b>Android: payment notifications</b>

Your phone reads the notification shown after a payment (Google Wallet or your bank's app), takes <b>only the amount</b> out of it, and sends that. The notification text and card details never leave the phone.

1. Install <b>MacroDroid</b> (free) from Google Play and allow it notification access.
2. <b>Add Macro</b> → Trigger: <b>Notification</b> → <b>Notification Received</b> → pick <b>Google Wallet</b> (or your bank's app).
3. Add a local text variable <code>amount</code>. Action: <b>Variables</b> → <b>Text Manipulation</b> → <b>Extract text</b> from <code>[notification]</code> with this regex, saved into <code>amount</code>:
<code>${PHONE_AMOUNT_REGEX}</code>
   It only matches an amount with cents next to a currency, so card digits like "•• 1234" are skipped.
4. Action: <b>Connectivity</b> → <b>HTTP Request</b>:
   • Method: POST, content type: application/json
   • URL: your link from /connect
   • Body: <code>{"amount":"[lv=amount]","merchant":"[notification_title]"}</code>
5. Save the macro. In Google Wallet, keep payment notifications on.

The bot accepts only <code>amount</code> and <code>merchant</code>. A request with any other field is rejected and nothing from it is saved.`;

export class ConnectCommand extends Command {
  constructor(public bot: Telegraf<IBotContext>) {
    super(bot);
  }

  private menuKeyboard(isConnected: boolean) {
    return Markup.inlineKeyboard([
      [
        Markup.button.callback(
          `${emoji.get("iphone")} iPhone setup`,
          CB_GUIDE_IPHONE,
        ),
        Markup.button.callback(
          `${emoji.get("robot")} Android setup`,
          CB_GUIDE_ANDROID,
        ),
      ],
      [
        Markup.button.callback(
          `${emoji.get("taxi")} In-app payments (iPhone)`,
          CB_GUIDE_IN_APP,
        ),
      ],
      [
        Markup.button.callback(
          isConnected
            ? "🔄 New link (old one stops working)"
            : "🔗 Create link",
          CB_NEW_LINK,
        ),
      ],
      ...(isConnected
        ? [[Markup.button.callback("🚫 Disconnect phone", CB_DISCONNECT)]]
        : []),
    ]);
  }

  private async sendNewLink(ctx: IBotContext) {
    const key = getSessionKeyFromContext(ctx);
    const baseUrl = getIngestPublicUrl();

    if (!key || !ctx.chat || !baseUrl || ctx.chat.type !== "private") {
      return;
    }

    const token = await paymentIngestService.issueToken(key, ctx.chat.id);
    const link = buildLink(baseUrl, token);

    await ctx.replyWithHTML(
      `${emoji.get("link")} Your personal link for automatic payments:

<code>${link}</code>

Keep it private: anyone with it can add payments to your bot. You can replace it any time with /${COMMAND_NAMES.CONNECT}.

Quick test from a computer:
<code>curl -X POST ${link} -H "Content-Type: application/json" -d '{"amount":"4,50 €","merchant":"Test"}'</code>`,
      this.menuKeyboard(true),
    );
  }

  handle(): void {
    this.bot.command(COMMAND_NAMES.CONNECT, async (ctx) => {
      const key = getSessionKeyFromContext(ctx);

      if (!key) {
        await ctx.reply("Cannot resolve session key for current chat");
        return;
      }

      if (!getIngestPublicUrl()) {
        await ctx.reply(
          "Automatic payment import isn't enabled on this bot yet: the server needs INGEST_PUBLIC_URL (its public HTTPS address) set.",
        );
        return;
      }

      const connection = await paymentIngestService.getConnection(key);
      const status = connection
        ? `Phone connected${
            connection.lastUsedAt
              ? `, last payment received ${connection.lastUsedAt.toISOString().slice(0, 16).replace("T", " ")} UTC`
              : ", no payments received yet"
          }.`
        : "No phone connected yet.";

      await ctx.reply(
        `${emoji.get("credit_card")} Automatic payments

Pay by phone and the payment is recorded here, no typing needed. Works with Apple Pay on iPhone and with payment notifications on Android.

${status}`,
        this.menuKeyboard(Boolean(connection)),
      );

      if (ctx.chat?.type !== "private") {
        await ctx.reply(
          "Open a private chat with the bot to get your link: it must stay secret.",
        );
        return;
      }

      if (!connection) {
        await this.sendNewLink(ctx);
      }
    });

    this.bot.action(CB_NEW_LINK, async (ctx) => {
      await ctx.answerCbQuery();
      await this.sendNewLink(ctx);
    });

    this.bot.action(CB_DISCONNECT, async (ctx) => {
      await ctx.answerCbQuery();
      const key = getSessionKeyFromContext(ctx);

      if (!key) {
        return;
      }

      await paymentIngestService.revokeToken(key);
      await ctx.reply(
        `${emoji.get("white_check_mark")} Phone disconnected. The old link no longer works.`,
      );
    });

    this.bot.action(CB_GUIDE_IPHONE, async (ctx) => {
      await ctx.answerCbQuery();
      await ctx.replyWithHTML(IPHONE_GUIDE);
    });

    this.bot.action(CB_GUIDE_IN_APP, async (ctx) => {
      await ctx.answerCbQuery();
      await ctx.replyWithHTML(IN_APP_GUIDE);
    });

    this.bot.action(CB_GUIDE_ANDROID, async (ctx) => {
      await ctx.answerCbQuery();
      await ctx.replyWithHTML(ANDROID_GUIDE);
    });

    this.bot.action(
      new RegExp(`^${CB_INGEST_CATEGORY}(\\d+):(\\d+)$`),
      async (ctx) => {
        await ctx.answerCbQuery();
        const key = getSessionKeyFromContext(ctx);

        if (!key) {
          return;
        }

        const result = await paymentIngestService.setCategory(
          key,
          Number(ctx.match[1]),
          Number(ctx.match[2]),
        );

        if (!result) {
          await ctx.reply(
            `This payment can't be changed here anymore. Use /${COMMAND_NAMES.TRANSACTIONS}.`,
          );
          return;
        }

        const message = ctx.callbackQuery.message;
        const lines =
          message && "text" in message ? message.text.split("\n") : [];
        const [header = "", amountLine = ""] = lines;
        const updatedAmountLine = amountLine.replace(
          / — #.*$/,
          ` — #${result.category}`,
        );
        const remembered = result.merchant
          ? `Saved. Next payments at ${result.merchant} get #${result.category} automatically.`
          : "Saved.";

        // Read again: more payments may have come in since this one.
        const limitStatus =
          result.type === "expense"
            ? await getDailyLimitStatusSafely(key, ctx.session)
            : null;
        const limitBlock = limitStatus ? `\n\n${limitStatus.text}` : "";

        await ctx
          .editMessageText(
            `${header}\n${updatedAmountLine} ${emoji.get("white_check_mark")}${limitBlock}\n\n${remembered}`,
          )
          .catch(() => ctx.reply(`${remembered}${limitBlock}`));

        if (result.budgetAlert) {
          await ctx.reply(result.budgetAlert);
        }
      },
    );

    this.bot.action(new RegExp(`^${CB_INGEST_DELETE}(\\d+)$`), async (ctx) => {
      await ctx.answerCbQuery();
      const key = getSessionKeyFromContext(ctx);

      if (!key) {
        return;
      }

      const deleted = await paymentIngestService.deleteImported(
        key,
        Number(ctx.match[1]),
      );
      const limitStatus =
        deleted === "expense"
          ? await getDailyLimitStatusSafely(key, ctx.session)
          : null;
      const text = deleted
        ? `${emoji.get("wastebasket")} Payment deleted.${limitStatus ? `\n\n${limitStatus.text}` : ""}`
        : `This payment can't be changed here anymore. Use /${COMMAND_NAMES.TRANSACTIONS}.`;

      await ctx.editMessageText(text).catch(() => ctx.reply(text));
    });
  }
}
