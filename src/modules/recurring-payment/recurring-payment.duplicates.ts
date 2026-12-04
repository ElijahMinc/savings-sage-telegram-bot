import { Telegram } from "telegraf";
import { IAmountData, TransactionType } from "@/types/app-context.interface";
import { getPaidMoney } from "@/modules/currency/money";
import { recurringPaymentService } from "./recurring-payment.service";
import { buildPhoneDuplicateMessage } from "./recurring-payment.messages";

/**
 * After a phone payment is recorded: if a recurring payment with the same
 * money and name was already recorded today, offer to keep only one.
 * Never throws: the phone payment itself is already saved.
 */
export const notifyIfRecurringDuplicate = async (
  telegram: Telegram,
  input: {
    chatId: number;
    key: string;
    type: TransactionType;
    transaction: IAmountData;
    merchant?: string;
  },
) => {
  if (input.type !== "expense") {
    return;
  }

  try {
    const charge = await recurringPaymentService.findChargeForPhonePayment(
      input.key,
      { ...getPaidMoney(input.transaction), merchant: input.merchant },
    );

    if (!charge) {
      return;
    }

    const { text, keyboard } = buildPhoneDuplicateMessage({
      charge,
      phoneTransactionId: input.transaction.id,
    });
    await telegram.sendMessage(input.chatId, text, keyboard);
  } catch (error) {
    console.error("Recurring duplicate check failed:", error);
  }
};
