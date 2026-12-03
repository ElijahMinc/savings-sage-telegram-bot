import { TIMEZONE_TO_COUNTRY_CURRENCY } from "./timezone-currency.data";

export const DEFAULT_CURRENCY = "EUR";

// `Intl.supportedValuesOf` is in Node 18+, but not in the es2016 lib typings.
const SUPPORTED_CURRENCIES = new Set<string>(
  (
    Intl as unknown as { supportedValuesOf(key: "currency"): string[] }
  ).supportedValuesOf("currency"),
);

const SEARCH_LOCALES = ["en", "ru", "uk", "pt", "es", "de", "pl"] as const;

/** Currencies that make sense as one-tap options for most users. */
const POPULAR_CURRENCIES = ["EUR", "USD", "GBP", "UAH", "PLN", "CHF"];

/** Extra one-tap options by Telegram `language_code`. */
const LANGUAGE_CURRENCIES: Record<string, string[]> = {
  uk: ["UAH", "EUR", "USD", "PLN"],
  ru: ["EUR", "USD", "UAH"],
  be: ["EUR", "USD", "PLN"],
  pt: ["EUR", "BRL", "USD"],
  es: ["EUR", "USD", "MXN"],
  de: ["EUR", "CHF"],
  fr: ["EUR", "CHF", "CAD"],
  it: ["EUR", "CHF"],
  pl: ["PLN", "EUR"],
  cs: ["CZK", "EUR"],
  hu: ["HUF", "EUR"],
  ro: ["RON", "EUR"],
  tr: ["TRY", "EUR"],
  kk: ["KZT", "USD"],
  ka: ["GEL", "USD"],
  en: ["USD", "GBP", "EUR"],
};

/**
 * Symbols users type next to an amount ("€12", "12$"). Ambiguous symbols
 * (¥, kr) are left out on purpose.
 */
export const CURRENCY_SYMBOLS: Readonly<Record<string, string>> = {
  R$: "BRL",
  "€": "EUR",
  $: "USD",
  "£": "GBP",
  "₴": "UAH",
  "₽": "RUB",
  "₺": "TRY",
  "₹": "INR",
  "₸": "KZT",
  "₾": "GEL",
  "₪": "ILS",
  zł: "PLN",
  Kč: "CZK",
};

/**
 * Lower-case codes accepted after an amount ("12 usd"). Upper-case input
 * accepts any ISO code, but lower-case words like "pen", "gel" or "all" are
 * more likely categories than currencies, so only common codes qualify.
 */
const LOWERCASE_CODES = new Set([
  "eur",
  "usd",
  "gbp",
  "uah",
  "pln",
  "chf",
  "czk",
  "huf",
  "ron",
  "sek",
  "nok",
  "dkk",
  "rub",
  "brl",
  "cad",
  "aud",
  "jpy",
  "cny",
  "inr",
  "ils",
  "kzt",
]);

export const isSupportedCurrency = (code: unknown): code is string =>
  typeof code === "string" && SUPPORTED_CURRENCIES.has(code);

/** Normalizes a currency typed after an amount, or null if it isn't one. */
export const currencyFromAmountToken = (token: string): string | null => {
  if (CURRENCY_SYMBOLS[token]) {
    return CURRENCY_SYMBOLS[token];
  }

  if (/^[A-Z]{3}$/.test(token) && SUPPORTED_CURRENCIES.has(token)) {
    return token;
  }

  if (LOWERCASE_CODES.has(token.toLowerCase())) {
    return token.toUpperCase();
  }

  return null;
};

export const getCurrencyName = (code: string, locale = "en") => {
  try {
    return (
      new Intl.DisplayNames([locale], { type: "currency" }).of(code) ?? code
    );
  } catch {
    return code;
  }
};

export const getCountryName = (countryCode: string, locale = "en") => {
  try {
    return (
      new Intl.DisplayNames([locale], { type: "region" }).of(countryCode) ??
      countryCode
    );
  } catch {
    return countryCode;
  }
};

export const getCountryCurrencyByTimezone = (
  timezone: string | undefined | null,
): { country: string; currency: string } | null => {
  if (!timezone) {
    return null;
  }

  const entry = TIMEZONE_TO_COUNTRY_CURRENCY[timezone];

  if (!entry || !isSupportedCurrency(entry[1])) {
    return null;
  }

  return { country: entry[0], currency: entry[1] };
};

const uniq = (values: (string | null | undefined)[]) =>
  values.filter(
    (value, index, all): value is string =>
      isSupportedCurrency(value) && all.indexOf(value) === index,
  );

/** One-tap currency options, most likely first. */
export const suggestCurrencies = (input: {
  languageCode?: string;
  timezone?: string;
  current?: string[];
  limit?: number;
}): string[] => {
  const language = input.languageCode?.toLowerCase().split("-")[0] ?? "";
  const fromTimezone = getCountryCurrencyByTimezone(input.timezone)?.currency;

  return uniq([
    ...(input.current ?? []),
    fromTimezone,
    ...(LANGUAGE_CURRENCIES[language] ?? []),
    ...POPULAR_CURRENCIES,
  ]).slice(0, input.limit ?? 6);
};

/** Finds currencies by ISO code, symbol or name in a few languages. */
export const searchCurrencies = (query: string, limit = 6): string[] => {
  const trimmed = query.trim();

  if (!trimmed) {
    return [];
  }

  const exact =
    CURRENCY_SYMBOLS[trimmed] ??
    (SUPPORTED_CURRENCIES.has(trimmed.toUpperCase())
      ? trimmed.toUpperCase()
      : null);

  if (exact) {
    return [exact];
  }

  const needle = trimmed.toLowerCase();
  const matches: string[] = [];

  for (const code of SUPPORTED_CURRENCIES) {
    const isMatch = SEARCH_LOCALES.some((locale) =>
      getCurrencyName(code, locale).toLowerCase().includes(needle),
    );

    if (isMatch) {
      matches.push(code);
    }
  }

  const popularity = (code: string) => {
    const index = POPULAR_CURRENCIES.indexOf(code);
    return index === -1 ? POPULAR_CURRENCIES.length : index;
  };

  return matches
    .sort((a, b) => popularity(a) - popularity(b) || a.localeCompare(b))
    .slice(0, limit);
};
