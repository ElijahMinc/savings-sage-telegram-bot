import { formatAmount } from "@/helpers/money.helper";
import {
  IAmountData,
  IOriginalMoney,
  SessionData,
} from "@/types/app-context.interface";
import { DEFAULT_CURRENCY, isSupportedCurrency } from "./currency.catalog";
import {
  convertMinorUnits,
  FxRateService,
  toRateDate,
} from "./fx-rate.service";

export const getBaseCurrency = (session: SessionData | null | undefined) =>
  isSupportedCurrency(session?.baseCurrency)
    ? session.baseCurrency
    : DEFAULT_CURRENCY;

export const getInputCurrency = (session: SessionData | null | undefined) =>
  isSupportedCurrency(session?.inputCurrency)
    ? session.inputCurrency
    : getBaseCurrency(session);

/** "12.50 EUR" */
export const formatMoney = (amount: number, currency: string) =>
  `${formatAmount(amount)} ${currency}`;

/** "12.00 USD (≈11.05 EUR)" for converted records, "11.05 EUR" otherwise. */
export const formatRecordMoney = (
  record: Pick<IAmountData, "amount" | "currency" | "original">,
) => {
  const main = formatMoney(record.amount, record.currency ?? DEFAULT_CURRENCY);

  if (!record.original || record.original.currency === record.currency) {
    return main;
  }

  return `${formatMoney(record.original.amount, record.original.currency)} (≈${main})`;
};

/**
 * Amount fields for a new record: converted to the main currency with the
 * rate of `date`, keeping what was actually paid in `original`.
 */
export const buildRecordMoney = async (input: {
  amount: number;
  currency: string;
  baseCurrency: string;
  date: Date;
  fx: Pick<FxRateService, "getRate">;
}): Promise<Pick<IAmountData, "amount" | "currency" | "original">> => {
  if (input.currency === input.baseCurrency) {
    return { amount: input.amount, currency: input.baseCurrency };
  }

  const rate = await input.fx.getRate(
    input.currency,
    input.baseCurrency,
    input.date,
  );

  return {
    amount: convertMinorUnits(input.amount, rate),
    currency: input.baseCurrency,
    original: {
      amount: input.amount,
      currency: input.currency,
      rate,
      rateDate: toRateDate(input.date),
    },
  };
};

/**
 * New amount after the user edits a record. The edited value is in the
 * currency they paid in, converted with the rate fixed on the record.
 */
export const applyEditedAmount = (
  record: Pick<IAmountData, "currency" | "original">,
  newAmount: number,
): Pick<IAmountData, "amount" | "original"> => {
  const original: IOriginalMoney | undefined = record.original;

  if (!original || original.currency === record.currency) {
    return { amount: newAmount };
  }

  return {
    amount: convertMinorUnits(newAmount, original.rate),
    original: { ...original, amount: newAmount },
  };
};

/** What the user paid: the original money, or the main amount itself. */
export const getPaidMoney = (
  record: Pick<IAmountData, "amount" | "currency" | "original">,
) =>
  record.original
    ? { amount: record.original.amount, currency: record.original.currency }
    : { amount: record.amount, currency: record.currency ?? DEFAULT_CURRENCY };

/**
 * Re-expresses a record in a new main currency, with the rate of its own
 * date. `dailyRates` maps "yyyy-MM-dd" to 1 paid currency = rate new currency.
 */
export const rebaseRecordMoney = (
  record: Pick<
    IAmountData,
    "amount" | "currency" | "original" | "created_date"
  >,
  newBase: string,
  dailyRates: Map<string, number> | undefined,
): Pick<IAmountData, "amount" | "currency" | "original"> => {
  const paid = getPaidMoney(record);

  if (paid.currency === newBase) {
    return { amount: paid.amount, currency: newBase, original: undefined };
  }

  const rateDate = toRateDate(new Date(record.created_date));
  const rate = dailyRates?.get(rateDate);

  if (rate == null) {
    throw new Error(
      `Missing ${paid.currency}->${newBase} rate for ${rateDate}`,
    );
  }

  return {
    amount: convertMinorUnits(paid.amount, rate),
    currency: newBase,
    original: { amount: paid.amount, currency: paid.currency, rate, rateDate },
  };
};
