import {
  CURRENCY_SYMBOLS,
  currencyFromAmountToken,
  isSupportedCurrency,
} from "@/modules/currency/currency.catalog";

export interface IParsedPayment {
  /** Minor units. */
  amount: number;
  currency?: string;
}

/**
 * What a phone sends: only the amount (e.g. "€4,50", formatted by the phone's
 * locale) and optionally the merchant. Card data must never be sent, so any
 * other field makes the whole request rejected unread.
 */
export interface IIngestPayload {
  amount?: unknown;
  currency?: unknown;
  merchant?: unknown;
  type?: unknown;
  /** Optional id from the phone, used to drop repeated deliveries. */
  id?: unknown;
}

const asText = (value: unknown, max = 500) => {
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }

  if (typeof value !== "string") {
    return undefined;
  }

  const trimmed = value.replace(/\s+/g, " ").trim();
  return trimmed ? trimmed.slice(0, max) : undefined;
};

const SYMBOLS = Object.keys(CURRENCY_SYMBOLS)
  .sort((a, b) => b.length - a.length)
  .map((symbol) => symbol.replace(/[$]/g, "\\$"));

const NUMBER = String.raw`\d(?:[\d.,'\u00A0\u202F ]*\d)?`;
const CURRENCY = String.raw`(?:${SYMBOLS.join("|")}|\b[A-Za-z]{3}\b)`;
const MONEY_REGEXPS = [
  new RegExp(`(${CURRENCY})\\s?-?(${NUMBER})`, "g"),
  new RegExp(`(${NUMBER})\\s?(${CURRENCY})`, "g"),
];

/**
 * "1.234,56", "1,234.56", "4,50", "4.5", "1 234", "12" -> minor units.
 * With one kind of separator, it is the decimal one only when 1-2 digits
 * follow it once ("4,50"); "1.234" is read as a thousand.
 */
export const parseLooseNumber = (raw: string): number | null => {
  const cleaned = raw.replace(/[\s\u00A0\u202F']/g, "");

  if (!/^\d[\d.,]*$/.test(cleaned)) {
    return null;
  }

  const lastDot = cleaned.lastIndexOf(".");
  const lastComma = cleaned.lastIndexOf(",");
  let integerPart = cleaned;
  let fraction = "";

  if (lastDot !== -1 && lastComma !== -1) {
    const decimalIndex = Math.max(lastDot, lastComma);
    integerPart = cleaned.slice(0, decimalIndex);
    fraction = cleaned.slice(decimalIndex + 1);
  } else if (lastDot !== -1 || lastComma !== -1) {
    const separator = lastDot !== -1 ? "." : ",";
    const parts = cleaned.split(separator);

    if (parts.length === 2 && parts[1].length <= 2) {
      [integerPart, fraction] = parts;
    }
  }

  // Thousands groups must be 3 digits: "1.234" yes, "1,2,3" no.
  const groups = integerPart.split(/[.,]/);

  if (
    groups.length > 1 &&
    (!/^\d{1,3}$/.test(groups[0]) ||
      groups.slice(1).some((group) => !/^\d{3}$/.test(group)))
  ) {
    return null;
  }

  integerPart = groups.join("");

  if (!/^\d+$/.test(integerPart) || !/^\d{0,2}$/.test(fraction)) {
    return null;
  }

  const value =
    Number(integerPart) * 100 + Number(fraction.padEnd(2, "0") || "0");

  return Number.isSafeInteger(value) && value > 0 ? value : null;
};

/** Symbols, upper-case ISO codes and common lower-case codes ("usd"). */
const toCurrency = (token: string | undefined) =>
  token ? (currencyFromAmountToken(token) ?? undefined) : undefined;

/** An explicit `currency` field may be any ISO code in any case. */
const toExplicitCurrency = (token: string | undefined) => {
  const upper = token?.toUpperCase();
  return upper && isSupportedCurrency(upper) ? upper : toCurrency(token);
};

/** "4,50" looks more like a price than "1234" (e.g. a card number). */
const hasCents = (raw: string) => /[.,]\d{2}$/.test(raw.trim());

/** Finds the first "amount + currency" in free text, like a bank push. */
export const findMoneyInText = (text: string): IParsedPayment | null => {
  const candidates: {
    index: number;
    cents: boolean;
    payment: IParsedPayment;
  }[] = [];

  MONEY_REGEXPS.forEach((regexp, regexpIndex) => {
    const currencyFirst = regexpIndex === 0;
    regexp.lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = regexp.exec(text))) {
      const rawNumber = currencyFirst ? match[2] : match[1];
      const currency = toCurrency(currencyFirst ? match[1] : match[2]);
      const amount = parseLooseNumber(rawNumber);

      if (currency && amount != null) {
        candidates.push({
          index: match.index,
          cents: hasCents(rawNumber),
          payment: { amount, currency },
        });
      }

      // Let the next search start inside this match, so "Card 1234 €4.50"
      // still finds "€4.50" after rejecting or keeping "1234 €".
      regexp.lastIndex = match.index + 1;
    }
  });

  candidates.sort(
    (a, b) => Number(b.cents) - Number(a.cents) || a.index - b.index,
  );
  return candidates[0]?.payment ?? null;
};

/** Reads "€4,50", "4.50 EUR", "USD 12", "12.5" or 12.5. */
export const parseAmountField = (value: unknown): IParsedPayment | null => {
  if (typeof value === "number") {
    const amount = Math.round(value * 100);
    return Number.isFinite(value) && amount > 0 ? { amount } : null;
  }

  const text = asText(value, 64);

  if (!text) {
    return null;
  }

  const inText = findMoneyInText(text);

  if (inText) {
    return inText;
  }

  const numberMatch = text.match(new RegExp(NUMBER));
  const amount = numberMatch ? parseLooseNumber(numberMatch[0]) : null;

  if (amount == null) {
    return null;
  }

  const currencyToken = text
    .replace(numberMatch![0], " ")
    .trim()
    .split(/\s+/)[0];
  const currency = currencyToken
    ? (CURRENCY_SYMBOLS[currencyToken] ??
      currencyFromAmountToken(currencyToken))
    : null;

  return { amount, ...(currency ? { currency } : {}) };
};

export interface INormalizedPayment {
  amount: number;
  currency?: string;
  merchant?: string;
  type: "expense" | "income";
  clientId?: string;
}

/**
 * Card data is never used or stored: a `card` field is ignored, and card
 * number fragments ("•• 1234", "*1234", "Visa 1234") are cut from names.
 */
const CARD_FRAGMENT =
  /(?:\b(?:visa|mastercard|master card|maestro|amex|american express|mir|card|cartão|carte|tarjeta|karta|картка|карта)\b\s*)?(?:[•*·.xX]{1,}\s*)?\d{4,}/gi;

export const stripCardData = (value: string) =>
  value.replace(CARD_FRAGMENT, " ").replace(/\s+/g, " ").trim();

export const ALLOWED_INGEST_FIELDS: readonly string[] = [
  "amount",
  "currency",
  "merchant",
  "type",
  "id",
];

const MAX_AMOUNT_LENGTH = 32;

/** Masked or long digit runs ("•• 1234", "*1234", "4111111111111111"). */
const looksLikeCardData = (value: string) =>
  /[•*]\s*\d/.test(value) ||
  /\d{5,}/.test(value.replace(/[\s\u00A0\u202F]/g, ""));

export type IngestPayloadError =
  | { error: "unexpected_fields"; fields: string[] }
  | { error: "card_data" }
  | { error: "amount_not_found" };

export const normalizeIngestPayload = (
  payload: Record<string, unknown>,
): INormalizedPayment | IngestPayloadError => {
  const unexpected = Object.keys(payload).filter(
    (field) => !ALLOWED_INGEST_FIELDS.includes(field),
  );

  // Field names only: values of fields we don't accept are never read.
  if (unexpected.length) {
    return { error: "unexpected_fields", fields: unexpected.slice(0, 10) };
  }

  const amountText = asText(payload.amount, 200);

  if (
    amountText &&
    (amountText.length > MAX_AMOUNT_LENGTH || looksLikeCardData(amountText))
  ) {
    return { error: "card_data" };
  }

  const parsed = parseAmountField(payload.amount);

  if (!parsed) {
    return { error: "amount_not_found" };
  }

  const merchantText = asText(payload.merchant, 120);
  const merchant = merchantText ? stripCardData(merchantText) : undefined;
  const explicitCurrency = toExplicitCurrency(asText(payload.currency, 8));
  const type =
    asText(payload.type)?.toLowerCase() === "income" ? "income" : "expense";

  return {
    amount: parsed.amount,
    currency: explicitCurrency ?? parsed.currency,
    merchant: merchant && !findMoneyInText(merchant) ? merchant : undefined,
    type,
    clientId: asText(payload.id, 120),
  };
};

/** "PINGO DOCE  Lisboa" -> "pingo doce lisboa", for remembering categories. */
export const normalizeMerchant = (merchant: string) =>
  merchant
    .toLowerCase()
    .replace(/[\s.,;:!?'"()[\]{}<>*#@&+=_/\\|~`^%$€£-]+/g, " ")
    .trim()
    .slice(0, 80);

/**
 * Regex for phone automations (Android notifications, iPhone email receipts
 * and bank SMS). It runs on the phone, so only the amount leaves it.
 * Exported so the guides and the tests use the same one.
 */
export const PHONE_AMOUNT_REGEX =
  "(?:[€$£₴]|zł|EUR|USD|GBP|UAH|PLN) ?\\d{1,3}(?:[., ]\\d{3})*[.,]\\d{2}|\\d{1,3}(?:[., ]\\d{3})*[.,]\\d{2} ?(?:[€$£₴]|zł|EUR|USD|GBP|UAH|PLN)";
