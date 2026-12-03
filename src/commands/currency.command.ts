import { Markup, Telegraf } from "telegraf";
import { message } from "telegraf/filters";
import * as emoji from "node-emoji";
import { Command } from "./command.class";
import { COMMAND_NAMES } from "@/constants";
import { IBotContext } from "@/types/app-context.interface";
import { getSessionKeyFromContext } from "@/helpers/getSessionKey.helper";
import { getTimezoneFromCoordinates } from "@/helpers/timezoneFromCoordinates.helper";
import { containsSlash } from "@/helpers/containsHash.helper";
import { transactionService } from "@/modules/transaction";
import {
  currencyService,
  DEFAULT_CURRENCY,
  FxRateUnavailableError,
  getBaseCurrency,
  getCountryCurrencyByTimezone,
  getCountryName,
  getCurrencyName,
  getInputCurrency,
  isSupportedCurrency,
  searchCurrencies,
  suggestCurrencies,
} from "@/modules/currency";

const CB_SET_INPUT = "cur_in:";
const CB_SET_BASE = "cur_base:";
const CB_CONFIRM_BASE = "cur_base_ok:";
const CB_SEARCH_INPUT = "cur_search_input";
const CB_SEARCH_BASE = "cur_search_base";
const CB_CHANGE_BASE = "cur_change_base";
const CB_CANCEL = "cur_cancel";

const DETECT_BY_LOCATION_TEXT = `${emoji.get("round_pushpin")} Detect by location`;

const CODE_PATTERN = "([A-Z]{3})";

const currencyLabel = (code: string) => `${code} · ${getCurrencyName(code)}`;

const buildCurrencyRows = (
  codes: string[],
  prefix: string,
  selected?: string,
) => {
  const rows = [];

  for (let i = 0; i < codes.length; i += 3) {
    rows.push(
      codes
        .slice(i, i + 3)
        .map((code) =>
          Markup.button.callback(
            code === selected ? `✓ ${code}` : code,
            `${prefix}${code}`,
          ),
        ),
    );
  }

  return rows;
};

const getSuggestions = (ctx: IBotContext, current: string[] = []) =>
  suggestCurrencies({
    languageCode: ctx.from?.language_code,
    timezone: ctx.session.timezone,
    current,
  });

/**
 * Asks a new user for the main currency: one tap on a likely currency, a
 * search, or detection from a shared location.
 */
export const promptCurrencyOnboarding = async (ctx: IBotContext) => {
  ctx.session.currencySearchFor = undefined;

  await ctx.reply(
    `${emoji.get("moneybag")} Which currency do you keep your budget in?`,
    Markup.inlineKeyboard([
      ...buildCurrencyRows(getSuggestions(ctx), CB_SET_BASE),
      [Markup.button.callback("🔎 Other currency", CB_SEARCH_BASE)],
    ]),
  );

  if (ctx.chat?.type === "private") {
    await ctx.reply(
      "Or share your location and I'll pick it for you (it also sets your local time for reminders).",
      Markup.keyboard([
        [Markup.button.locationRequest(DETECT_BY_LOCATION_TEXT)],
      ])
        .oneTime()
        .resize(),
    );
  }
};

/**
 * Sets EUR as the main currency for users who never chose one. Returns a note
 * to append to the reply the first time, so they know how to change it.
 */
export const ensureBaseCurrency = (ctx: IBotContext): string | null => {
  if (isSupportedCurrency(ctx.session.baseCurrency)) {
    return null;
  }

  ctx.session.baseCurrency = DEFAULT_CURRENCY;

  return `\n\nAmounts are kept in ${DEFAULT_CURRENCY}. Change it any time: /${COMMAND_NAMES.CURRENCY}`;
};

/** Text for amounts typed in a currency other than the main one. */
export const describeFxError = (error: unknown) =>
  error instanceof FxRateUnavailableError
    ? `${emoji.get("warning")} Couldn't get the exchange rate right now. Try again in a minute, or enter the amount in your main currency.`
    : null;

export class CurrencyCommand extends Command {
  constructor(public bot: Telegraf<IBotContext>) {
    super(bot);
  }

  private async showMenu(ctx: IBotContext, prefix = "") {
    const base = getBaseCurrency(ctx.session);
    const input = getInputCurrency(ctx.session);
    const travelLine =
      input === base
        ? "Travelling? Pick the local currency: new amounts will be converted to your main currency at the day's rate."
        : `${emoji.get("airplane")} Travel mode: amounts you type are in ${input} and are converted to ${base}. Pick ${base} to switch it off.`;

    await ctx.reply(
      `${prefix}${emoji.get("currency_exchange")} Main currency: ${currencyLabel(base)}
Budgets, totals and reports use it.

Amounts you type are in: ${input}

${travelLine}`,
      Markup.inlineKeyboard([
        ...buildCurrencyRows(
          getSuggestions(ctx, [base, input]),
          CB_SET_INPUT,
          input,
        ),
        [Markup.button.callback("🔎 Other currency", CB_SEARCH_INPUT)],
        [Markup.button.callback("Change main currency", CB_CHANGE_BASE)],
      ]),
    );
  }

  private async setInputCurrency(ctx: IBotContext, code: string) {
    if (!isSupportedCurrency(ctx.session.baseCurrency)) {
      ctx.session.baseCurrency = DEFAULT_CURRENCY;
    }

    const base = getBaseCurrency(ctx.session);
    ctx.session.inputCurrency = code;
    ctx.session.currencySearchFor = undefined;

    await ctx.reply(
      code === base
        ? `${emoji.get("white_check_mark")} Amounts are in ${base} again.`
        : `${emoji.get("white_check_mark")} Now amounts you type are in ${code}. They are converted to ${base} at the day's rate.\nBack to ${base}: /${COMMAND_NAMES.CURRENCY}`,
    );
  }

  private async applyBaseCurrency(ctx: IBotContext, key: string, code: string) {
    const isFirstChoice = !isSupportedCurrency(ctx.session.baseCurrency);

    try {
      const patch = await currencyService.changeBaseCurrency(
        key,
        ctx.session,
        code,
      );
      Object.assign(ctx.session, patch);
      ctx.session.currencySearchFor = undefined;
    } catch (error) {
      console.error("Failed to change main currency:", error);
      await ctx.reply(
        describeFxError(error) ??
          "Couldn't change the currency. Nothing was changed, please try again.",
      );
      return;
    }

    if (isFirstChoice) {
      await ctx.reply(
        `${emoji.get("white_check_mark")} Budget currency: ${currencyLabel(code)}.

Just send an amount to record it:
5
5 products
+1000 salary

Paying in another currency? Add it to the amount, like "12 usd", or switch with /${COMMAND_NAMES.CURRENCY}.`,
        Markup.removeKeyboard(),
      );
      return;
    }

    await ctx.reply(
      `${emoji.get("white_check_mark")} Main currency is now ${currencyLabel(code)}. Your records and savings goal were converted.`,
    );
  }

  private async askBaseCurrency(ctx: IBotContext, key: string, code: string) {
    const current = getBaseCurrency(ctx.session);

    if (!isSupportedCurrency(ctx.session.baseCurrency)) {
      const hasRecords = await transactionService.hasAnyTransactions(key);

      if (!hasRecords) {
        await this.applyBaseCurrency(ctx, key, code);
        return;
      }
    }

    if (code === current && isSupportedCurrency(ctx.session.baseCurrency)) {
      await ctx.reply(`Main currency is already ${current}.`);
      return;
    }

    await ctx.reply(
      `Change main currency from ${current} to ${code}?

All records are converted at the rate of their own day, and your savings goal at today's rate.`,
      Markup.inlineKeyboard([
        [
          Markup.button.callback(
            `Yes, switch to ${code}`,
            `${CB_CONFIRM_BASE}${code}`,
          ),
        ],
        [Markup.button.callback("Cancel", CB_CANCEL)],
      ]),
    );
  }

  private async askSearch(ctx: IBotContext, target: "base" | "input") {
    ctx.session.currencySearchFor = target;
    await ctx.reply(
      'Type the currency code or name, for example "PLN" or "zloty".',
      Markup.inlineKeyboard([[Markup.button.callback("Cancel", CB_CANCEL)]]),
    );
  }

  handle(): void {
    this.bot.command(COMMAND_NAMES.CURRENCY, async (ctx) => {
      ctx.session.currencySearchFor = undefined;
      await this.showMenu(ctx);
    });

    this.bot.action(
      new RegExp(`^${CB_SET_INPUT}${CODE_PATTERN}$`),
      async (ctx) => {
        await ctx.answerCbQuery();
        const code = ctx.match[1];

        if (isSupportedCurrency(code)) {
          await this.setInputCurrency(ctx, code);
        }
      },
    );

    this.bot.action(
      new RegExp(`^${CB_SET_BASE}${CODE_PATTERN}$`),
      async (ctx) => {
        await ctx.answerCbQuery();
        const key = getSessionKeyFromContext(ctx);
        const code = ctx.match[1];

        if (key && isSupportedCurrency(code)) {
          await this.askBaseCurrency(ctx, key, code);
        }
      },
    );

    this.bot.action(
      new RegExp(`^${CB_CONFIRM_BASE}${CODE_PATTERN}$`),
      async (ctx) => {
        await ctx.answerCbQuery();
        const key = getSessionKeyFromContext(ctx);
        const code = ctx.match[1];

        if (key && isSupportedCurrency(code)) {
          await ctx.editMessageReplyMarkup(undefined).catch(() => undefined);
          await this.applyBaseCurrency(ctx, key, code);
        }
      },
    );

    this.bot.action(CB_CHANGE_BASE, async (ctx) => {
      await ctx.answerCbQuery();
      const base = getBaseCurrency(ctx.session);

      await ctx.reply(
        "Choose your main currency:",
        Markup.inlineKeyboard([
          ...buildCurrencyRows(getSuggestions(ctx, [base]), CB_SET_BASE, base),
          [Markup.button.callback("🔎 Other currency", CB_SEARCH_BASE)],
        ]),
      );
    });

    this.bot.action(CB_SEARCH_INPUT, async (ctx) => {
      await ctx.answerCbQuery();
      await this.askSearch(ctx, "input");
    });

    this.bot.action(CB_SEARCH_BASE, async (ctx) => {
      await ctx.answerCbQuery();
      await this.askSearch(ctx, "base");
    });

    this.bot.action(CB_CANCEL, async (ctx) => {
      await ctx.answerCbQuery();
      ctx.session.currencySearchFor = undefined;
      await ctx.editMessageReplyMarkup(undefined).catch(() => undefined);
    });

    this.bot.on(message("location"), async (ctx, next) => {
      const timezone = getTimezoneFromCoordinates(
        ctx.message.location.latitude,
        ctx.message.location.longitude,
      );
      const detected = getCountryCurrencyByTimezone(timezone);
      const isOnboarding = !isSupportedCurrency(ctx.session.baseCurrency);

      if (!isOnboarding) {
        if (detected && detected.currency !== getInputCurrency(ctx.session)) {
          await ctx.reply(
            `${emoji.get("round_pushpin")} Looks like you're in ${getCountryName(detected.country)}. Enter amounts in ${detected.currency}?`,
            Markup.inlineKeyboard([
              [
                Markup.button.callback(
                  `Switch to ${detected.currency}`,
                  `${CB_SET_INPUT}${detected.currency}`,
                ),
              ],
              [
                Markup.button.callback(
                  `Keep ${getInputCurrency(ctx.session)}`,
                  CB_CANCEL,
                ),
              ],
            ]),
          );
        }

        return next();
      }

      if (timezone) {
        ctx.session.timezone = timezone;
      }

      const timezoneLine = timezone ? `Local time: ${timezone}.\n` : "";

      if (!detected) {
        await ctx.reply(
          `${timezoneLine}Couldn't tell the currency from your location. Pick it below.`,
          Markup.removeKeyboard(),
        );
        await promptCurrencyOnboarding(ctx);
        return;
      }

      await ctx.reply(
        timezone ? `Local time: ${timezone}.` : "Got it.",
        Markup.removeKeyboard(),
      );
      await ctx.reply(
        `${emoji.get("round_pushpin")} Looks like you're in ${getCountryName(detected.country)}. Keep your budget in ${currencyLabel(detected.currency)}?`,
        Markup.inlineKeyboard([
          [
            Markup.button.callback(
              `${emoji.get("white_check_mark")} Yes, ${detected.currency}`,
              `${CB_SET_BASE}${detected.currency}`,
            ),
          ],
          [Markup.button.callback("Other currency", CB_SEARCH_BASE)],
        ]),
      );
    });

    this.bot.on(message("text"), async (ctx, next) => {
      const target = ctx.session.currencySearchFor;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const inScene = Boolean((ctx as any).scene?.current);

      if (!target || inScene) {
        return next();
      }

      const text = ctx.message.text;

      if (containsSlash(text)) {
        ctx.session.currencySearchFor = undefined;
        return next();
      }

      const found = searchCurrencies(text);

      if (!found.length) {
        await ctx.reply(
          'Nothing found. Try the 3-letter code, for example "PLN".',
          Markup.inlineKeyboard([
            [Markup.button.callback("Cancel", CB_CANCEL)],
          ]),
        );
        return;
      }

      ctx.session.currencySearchFor = undefined;

      await ctx.reply(
        found.length === 1 ? "Found it:" : "Pick one:",
        Markup.inlineKeyboard(
          found.map((code) => [
            Markup.button.callback(
              currencyLabel(code),
              `${target === "base" ? CB_SET_BASE : CB_SET_INPUT}${code}`,
            ),
          ]),
        ),
      );
    });
  }
}
