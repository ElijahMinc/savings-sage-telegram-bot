import { Markup } from "telegraf";
import * as emoji from "node-emoji";
import { formatMoney, formatRecordMoney } from "@/modules/currency/money";
import { IAmountData, TransactionType } from "@/types/app-context.interface";
import { IngestPayloadError } from "./payment.parser";

export const CB_INGEST_CATEGORY = "ing_c:";
export const CB_INGEST_DELETE = "ing_del:";

const categoryLabel = (category: string) =>
  category.startsWith("#") ? category : `#${category}`;

export const buildImportedPaymentMessage = (input: {
  transaction: IAmountData;
  type: TransactionType;
  merchant?: string;
  rememberedCategory: boolean;
  categories: string[];
  /** Today's spending against the daily limit, shown for expenses. */
  limitStatus?: string | null;
}) => {
  const sign = input.type === "income" ? "+" : "-";
  const source = input.merchant;
  const hint = input.rememberedCategory
    ? `Category remembered for ${input.merchant}. Change it below if needed.`
    : input.merchant
      ? `Pick a category. I'll remember it for ${input.merchant}.`
      : "Pick a category.";

  const text = [
    `${emoji.get("credit_card")} ${source || "Phone payment"}`,
    `${sign}${formatRecordMoney(input.transaction)} — ${categoryLabel(input.transaction.category)}`,
    ...(input.limitStatus ? ["", input.limitStatus] : []),
    "",
    hint,
  ].join("\n");

  const rows = [];

  for (let i = 0; i < input.categories.length; i += 3) {
    rows.push(
      input.categories
        .slice(i, i + 3)
        .map((category, offset) =>
          Markup.button.callback(
            category,
            `${CB_INGEST_CATEGORY}${input.transaction.id}:${i + offset}`,
          ),
        ),
    );
  }

  rows.push([
    Markup.button.callback(
      `Delete ${emoji.get("wastebasket")}`,
      `${CB_INGEST_DELETE}${input.transaction.id}`,
    ),
  ]);

  return { text, keyboard: Markup.inlineKeyboard(rows) };
};

export const buildRejectedPaymentMessage = (reason: IngestPayloadError) => {
  const details =
    reason.error === "unexpected_fields"
      ? `It had fields I don't accept (${reason.fields.join(", ")}). Send only amount and, if you like, merchant.`
      : reason.error === "card_data"
        ? "The amount looked like it contained card digits, so it was dropped."
        : "I couldn't find the amount in it.";

  return `${emoji.get("warning")} A payment came from your phone but was not recorded. ${details}\n\nNothing from it was saved. Check the setup: /connect`;
};

export const buildFxUnavailableMessage = (input: {
  amount: number;
  currency: string;
  merchant?: string;
}) =>
  `${emoji.get("warning")} A payment of ${formatMoney(input.amount, input.currency)}${input.merchant ? ` at ${input.merchant}` : ""} came from your phone, but I couldn't get the exchange rate, so it was not recorded. Please add it by hand.`;
