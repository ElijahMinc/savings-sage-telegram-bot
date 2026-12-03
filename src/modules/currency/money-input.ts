import { parseAmount } from "@/helpers/money.helper";
import { CURRENCY_SYMBOLS, currencyFromAmountToken } from "./currency.catalog";

export interface IMoneyInput {
  /** Amount in minor units (cents). */
  amount: number;
  isIncome: boolean;
  /** Set only when the user typed a currency ("12 usd", "$12", "12€"). */
  currency?: string;
  /** Whatever follows the amount and currency, e.g. a category. */
  rest?: string;
}

const AMOUNT_REGEXP =
  /^(\+)?\s*(\S*?)\s*(\d{1,3}(?:[ \u00A0]\d{3})*|\d+)(?!\d)([.,]\d{1,2})?(?!\d)([^]*)$/;

/**
 * Parses "450", "450 taxi", "+1000 salary", "12 usd taxi", "$12", "12€ cafe".
 * The currency is optional: without it the caller uses the user's current
 * input currency.
 */
export const parseMoneyInput = (
  text: string,
  options: { allowIncomeSign?: boolean } = {},
): IMoneyInput | null => {
  const match = text.trim().match(AMOUNT_REGEXP);

  if (!match) {
    return null;
  }

  const [, plus, prefix, integerPart, decimalPart = "", tail] = match;

  if (plus && !options.allowIncomeSign) {
    return null;
  }

  let currency: string | undefined;

  if (prefix) {
    const prefixCurrency = CURRENCY_SYMBOLS[prefix];

    if (!prefixCurrency) {
      return null;
    }

    currency = prefixCurrency;
  }

  const amount = parseAmount(`${integerPart}${decimalPart}`);

  if (amount == null || amount <= 0) {
    return null;
  }

  let rest = tail;

  if (rest.length) {
    const [firstToken] = rest.trimStart().split(/\s+/, 1);
    const tokenCurrency = currencyFromAmountToken(firstToken);
    const startsWithSpace = /^\s/.test(rest);

    if (tokenCurrency && !currency) {
      currency = tokenCurrency;
      rest = rest.trimStart().slice(firstToken.length);
    } else if (!startsWithSpace) {
      return null;
    }

    if (rest.length && !/^\s/.test(rest)) {
      return null;
    }
  }

  const trimmedRest = rest.trim();

  return {
    amount,
    isIncome: Boolean(plus),
    ...(currency ? { currency } : {}),
    ...(trimmedRest ? { rest: trimmedRest } : {}),
  };
};
