import { Markup } from "telegraf";
import * as emoji from "node-emoji";
import { formatMoney, formatRecordMoney } from "@/modules/currency/money";
import { IAmountData } from "@/types/app-context.interface";
import { describeSchedule, formatDueDate } from "./recurring-schedule";
import type { IRecurringCharge, IRecurringPayment } from "./recurring-payment.service";

export const CB_RECURRING = {
  LIST: "rc_list",
  ADD: "rc_add",
  ITEM: "rc_item:",
  PAUSE: "rc_pause:",
  RESUME: "rc_resume:",
  EDIT: "rc_edit:",
  DELETE: "rc_del:",
  DELETE_CONFIRM: "rc_delc:",
  CHARGE_OK: "rc_ok:",
  CHARGE_AMOUNT: "rc_amt:",
  CHARGE_SKIP: "rc_skip:",
  CHARGE_KEEP_AMOUNT: "rc_keepamt:",
  DUPLICATE_DELETE: "rc_dupdel:",
  DUPLICATE_KEEP: "rc_dupkeep",
} as const;

export type RecurringEditField = "amount" | "title" | "category" | "schedule";

const categoryLabel = (category: string) =>
  category.startsWith("#") ? category : `#${category}`;

const paymentLine = (payment: IRecurringPayment) =>
  `${payment.title} — ${formatMoney(payment.amount, payment.currency)}, ${describeSchedule(payment.schedule)}`;

export const buildRecurringListMessage = (input: {
  payments: IRecurringPayment[];
  monthlyTotal: {
    total: number;
    currency: string;
    unconverted: { amount: number; currency: string }[];
  };
}) => {
  const { payments, monthlyTotal } = input;

  if (!payments.length) {
    return {
      text: `${emoji.get("repeat")} Recurring payments

Rent, subscriptions and other regular bills. Add one and the bot records it as an expense on its day, so you don't have to.`,
      keyboard: Markup.inlineKeyboard([
        [Markup.button.callback("➕ Add payment", CB_RECURRING.ADD)],
      ]),
    };
  }

  const lines = payments.map((payment, index) => {
    const state =
      payment.status === "paused"
        ? " ⏸ paused"
        : `, next ${formatDueDate(payment.nextDueDate)}`;
    return `${index + 1}. ${paymentLine(payment)} ${categoryLabel(payment.category)}${state}`;
  });
  const extra = monthlyTotal.unconverted
    .map((item) => ` + ${formatMoney(item.amount, item.currency)}`)
    .join("");

  const rows = payments.map((payment, index) => [
    Markup.button.callback(
      `${payment.status === "paused" ? "⏸ " : ""}${index + 1}. ${payment.title}`,
      `${CB_RECURRING.ITEM}${payment.id}`,
    ),
  ]);
  rows.push([Markup.button.callback("➕ Add payment", CB_RECURRING.ADD)]);

  return {
    text: `${emoji.get("repeat")} Recurring payments

${lines.join("\n")}

Fixed costs per month: ${formatMoney(monthlyTotal.total, monthlyTotal.currency)}${extra}
They are recorded automatically on their day. Tap one to change it.`,
    keyboard: Markup.inlineKeyboard(rows),
  };
};

export const buildRecurringItemMessage = (payment: IRecurringPayment) => {
  const isPaused = payment.status === "paused";
  const text = `${emoji.get("repeat")} ${payment.title}

Amount: ${formatMoney(payment.amount, payment.currency)}
Category: ${categoryLabel(payment.category)}
Schedule: ${describeSchedule(payment.schedule)}
${isPaused ? "Paused: nothing is recorded until you resume it." : `Next record: ${formatDueDate(payment.nextDueDate)}`}`;

  return {
    text,
    keyboard: Markup.inlineKeyboard([
      [
        isPaused
          ? Markup.button.callback(
              "▶️ Resume",
              `${CB_RECURRING.RESUME}${payment.id}`,
            )
          : Markup.button.callback(
              "⏸ Pause",
              `${CB_RECURRING.PAUSE}${payment.id}`,
            ),
        Markup.button.callback(
          "🗑 Delete",
          `${CB_RECURRING.DELETE}${payment.id}`,
        ),
      ],
      [
        Markup.button.callback(
          "✏️ Amount",
          `${CB_RECURRING.EDIT}${payment.id}:amount`,
        ),
        Markup.button.callback(
          "✏️ Name",
          `${CB_RECURRING.EDIT}${payment.id}:title`,
        ),
      ],
      [
        Markup.button.callback(
          "✏️ Category",
          `${CB_RECURRING.EDIT}${payment.id}:category`,
        ),
        Markup.button.callback(
          "🗓 Schedule",
          `${CB_RECURRING.EDIT}${payment.id}:schedule`,
        ),
      ],
      [Markup.button.callback("← All payments", CB_RECURRING.LIST)],
    ]),
  };
};

export const buildDeleteConfirmMessage = (payment: IRecurringPayment) => ({
  text: `Delete "${payment.title}"? Expenses already recorded stay in your history.`,
  keyboard: Markup.inlineKeyboard([
    [
      Markup.button.callback(
        "🗑 Yes, delete",
        `${CB_RECURRING.DELETE_CONFIRM}${payment.id}`,
      ),
      Markup.button.callback("Cancel", `${CB_RECURRING.ITEM}${payment.id}`),
    ],
  ]),
});

/** Sent by the worker after it records a recurring payment. */
export const buildChargeRecordedMessage = (input: {
  charge: IRecurringCharge;
  transaction: IAmountData;
  walletDuplicate: { merchant?: string } | null;
  /** Today's day-to-day spending against the daily limit. */
  limitStatus?: string | null;
}) => {
  const { charge, transaction, walletDuplicate } = input;
  // Recurring payments are set aside in advance, so they don't use up the
  // daily limit; the block still shows where today stands.
  const limitBlock = input.limitStatus ? `\n\n${input.limitStatus}` : "";
  const header = `${emoji.get("repeat")} Recurring payment recorded: ${charge.title}
-${formatRecordMoney(transaction)} — ${categoryLabel(charge.category)}${limitBlock}`;

  if (walletDuplicate) {
    return {
      text: `${header}

${emoji.get("warning")} A payment from your phone today looks the same${walletDuplicate.merchant ? ` (${walletDuplicate.merchant})` : ""}. Keep only one?`,
      keyboard: Markup.inlineKeyboard([
        [
          Markup.button.callback(
            "Keep one",
            `${CB_RECURRING.CHARGE_SKIP}${charge.id}`,
          ),
          Markup.button.callback(
            "Keep both",
            `${CB_RECURRING.CHARGE_OK}${charge.id}`,
          ),
        ],
      ]),
    };
  }

  return {
    text: header,
    keyboard: Markup.inlineKeyboard([
      [
        Markup.button.callback("👌 OK", `${CB_RECURRING.CHARGE_OK}${charge.id}`),
        Markup.button.callback(
          "✏️ Change amount",
          `${CB_RECURRING.CHARGE_AMOUNT}${charge.id}`,
        ),
      ],
      [
        Markup.button.callback(
          "Skip this time",
          `${CB_RECURRING.CHARGE_SKIP}${charge.id}`,
        ),
      ],
    ]),
  };
};

export const buildChargeFailedMessage = (payment: IRecurringPayment) =>
  `${emoji.get("warning")} I couldn't record the recurring payment "${payment.title}" (${formatMoney(payment.amount, payment.currency)}): the exchange rate wasn't available. Please add it by hand. The next one is on ${formatDueDate(payment.nextDueDate)}.`;

/** Sent after a phone payment that matches a recurring one recorded today. */
export const buildPhoneDuplicateMessage = (input: {
  charge: IRecurringCharge;
  phoneTransactionId: number;
}) => ({
  text: `${emoji.get("warning")} This looks like your recurring payment "${input.charge.title}", which was already recorded today. Keep only one?`,
  keyboard: Markup.inlineKeyboard([
    [
      Markup.button.callback(
        "Keep one",
        `${CB_RECURRING.DUPLICATE_DELETE}${input.phoneTransactionId}`,
      ),
      Markup.button.callback("Keep both", CB_RECURRING.DUPLICATE_KEEP),
    ],
  ]),
});
