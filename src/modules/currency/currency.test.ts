import "../../register-aliases";
import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { parseMoneyInput } from "./money-input";
import {
  getCountryCurrencyByTimezone,
  searchCurrencies,
  suggestCurrencies,
} from "./currency.catalog";
import {
  FxRateService,
  FxRateUnavailableError,
  IFxRateRow,
} from "./fx-rate.service";
import {
  applyEditedAmount,
  buildRecordMoney,
  formatRecordMoney,
  getBaseCurrency,
  getInputCurrency,
  rebaseRecordMoney,
} from "./money";

describe("parseMoneyInput", () => {
  it("keeps the old formats without a currency", () => {
    assert.deepEqual(parseMoneyInput("450"), {
      amount: 45000,
      isIncome: false,
    });
    assert.deepEqual(parseMoneyInput("450,50 taxi"), {
      amount: 45050,
      isIncome: false,
      rest: "taxi",
    });
    assert.deepEqual(parseMoneyInput("1 200"), {
      amount: 120000,
      isIncome: false,
    });
    assert.deepEqual(
      parseMoneyInput("+1000 salary", { allowIncomeSign: true }),
      {
        amount: 100000,
        isIncome: true,
        rest: "salary",
      },
    );
  });

  it("reads long numbers without separators", () => {
    assert.deepEqual(parseMoneyInput("50000"), {
      amount: 5000000,
      isIncome: false,
    });
    assert.deepEqual(parseMoneyInput("1500 usd"), {
      amount: 150000,
      isIncome: false,
      currency: "USD",
    });
  });

  it("reads a currency code or symbol around the amount", () => {
    assert.deepEqual(parseMoneyInput("12 usd taxi"), {
      amount: 1200,
      isIncome: false,
      currency: "USD",
      rest: "taxi",
    });
    assert.deepEqual(parseMoneyInput("$12.5"), {
      amount: 1250,
      isIncome: false,
      currency: "USD",
    });
    assert.deepEqual(parseMoneyInput("12€ cafe"), {
      amount: 1200,
      isIncome: false,
      currency: "EUR",
      rest: "cafe",
    });
    assert.deepEqual(parseMoneyInput("R$ 30"), {
      amount: 3000,
      isIncome: false,
      currency: "BRL",
    });
    assert.deepEqual(parseMoneyInput("40 PLN"), {
      amount: 4000,
      isIncome: false,
      currency: "PLN",
    });
  });

  it("treats ambiguous lower-case words as categories", () => {
    assert.deepEqual(parseMoneyInput("5 pen"), {
      amount: 500,
      isIncome: false,
      rest: "pen",
    });
  });

  it("rejects malformed input", () => {
    assert.equal(parseMoneyInput("abc"), null);
    assert.equal(parseMoneyInput("12abc"), null);
    assert.equal(parseMoneyInput("0"), null);
    assert.equal(parseMoneyInput("+5"), null);
    assert.equal(parseMoneyInput("x12"), null);
    assert.equal(parseMoneyInput("12.345"), null);
  });
});

describe("currency catalog", () => {
  it("maps a timezone to country and currency", () => {
    assert.deepEqual(getCountryCurrencyByTimezone("Europe/Lisbon"), {
      country: "PT",
      currency: "EUR",
    });
    assert.deepEqual(getCountryCurrencyByTimezone("Europe/Kyiv"), {
      country: "UA",
      currency: "UAH",
    });
    assert.equal(getCountryCurrencyByTimezone("Nowhere/City"), null);
  });

  it("suggests location and language currencies first", () => {
    const suggestions = suggestCurrencies({
      languageCode: "uk",
      timezone: "Europe/Warsaw",
    });

    assert.equal(suggestions[0], "PLN");
    assert.ok(suggestions.includes("UAH"));
    assert.ok(suggestions.length <= 6);
    assert.equal(new Set(suggestions).size, suggestions.length);
  });

  it("finds currencies by code, symbol and name", () => {
    assert.deepEqual(searchCurrencies("pln"), ["PLN"]);
    assert.deepEqual(searchCurrencies("₴"), ["UAH"]);
    assert.ok(searchCurrencies("zloty").includes("PLN"));
    assert.ok(searchCurrencies("злот").includes("PLN"));
    assert.deepEqual(searchCurrencies("qwertyuiop"), []);
  });
});

const rows = (pairs: [string, number][]): IFxRateRow[] =>
  pairs.map(([date, rate]) => ({ date, base: "USD", quote: "EUR", rate }));

describe("FxRateService", () => {
  it("fills weekends with the previous rate", async () => {
    const service = new FxRateService(async () =>
      rows([
        ["2026-11-27", 0.9],
        ["2026-11-30", 0.95],
      ]),
    );

    const rates = await service.getDailyRates(
      "USD",
      "EUR",
      new Date("2026-11-28T12:00:00Z"),
      new Date("2026-11-30T12:00:00Z"),
    );

    assert.deepEqual(Object.fromEntries(rates), {
      "2026-11-28": 0.9,
      "2026-11-29": 0.9,
      "2026-11-30": 0.95,
    });
  });

  it("caches a rate and stores only past days", async () => {
    let calls = 0;
    const stored: IFxRateRow[] = [];
    const service = new FxRateService(
      async () => {
        calls += 1;
        return rows([["2026-11-27", 0.9]]);
      },
      { get: async () => null, set: async (row) => void stored.push(row) },
    );
    const date = new Date("2026-11-27T10:00:00Z");

    assert.equal(await service.getRate("USD", "EUR", date), 0.9);
    assert.equal(await service.getRate("USD", "EUR", date), 0.9);
    assert.equal(calls, 1);
    assert.equal(stored.length, 1);
    assert.equal(await service.getRate("EUR", "EUR", date), 1);
  });

  it("reports a missing rate", async () => {
    const service = new FxRateService(async () => {
      throw new Error("network down");
    });

    await assert.rejects(
      service.getRate("USD", "EUR", new Date("2026-11-27T10:00:00Z")),
      FxRateUnavailableError,
    );
  });
});

describe("money helpers", () => {
  const fx = { getRate: async () => 0.9 };
  const date = new Date("2026-11-27T10:00:00Z");

  it("falls back to EUR and to the main currency", () => {
    assert.equal(getBaseCurrency({}), "EUR");
    assert.equal(getBaseCurrency({ baseCurrency: "nope" }), "EUR");
    assert.equal(getInputCurrency({ baseCurrency: "UAH" }), "UAH");
    assert.equal(
      getInputCurrency({ baseCurrency: "UAH", inputCurrency: "PLN" }),
      "PLN",
    );
  });

  it("converts to the main currency and keeps what was paid", async () => {
    const money = await buildRecordMoney({
      amount: 1200,
      currency: "USD",
      baseCurrency: "EUR",
      date,
      fx,
    });

    assert.deepEqual(money, {
      amount: 1080,
      currency: "EUR",
      original: {
        amount: 1200,
        currency: "USD",
        rate: 0.9,
        rateDate: "2026-11-27",
      },
    });
    assert.equal(formatRecordMoney(money), "12.00 USD (≈10.80 EUR)");
  });

  it("does not convert amounts in the main currency", async () => {
    const money = await buildRecordMoney({
      amount: 500,
      currency: "EUR",
      baseCurrency: "EUR",
      date,
      fx,
    });

    assert.deepEqual(money, { amount: 500, currency: "EUR" });
    assert.equal(formatRecordMoney(money), "5.00 EUR");
  });

  it("applies an edited amount with the stored rate", () => {
    const record = {
      currency: "EUR",
      original: {
        amount: 1200,
        currency: "USD",
        rate: 0.9,
        rateDate: "2026-11-27",
      },
    };

    assert.deepEqual(applyEditedAmount(record, 2000), {
      amount: 1800,
      original: { ...record.original, amount: 2000 },
    });
    assert.deepEqual(applyEditedAmount({ currency: "EUR" }, 2000), {
      amount: 2000,
    });
  });

  it("rebases records with the rate of their own day", () => {
    const created = new Date("2026-11-27T10:00:00Z");
    const rates = new Map([["2026-11-27", 45]]);

    assert.deepEqual(
      rebaseRecordMoney(
        { amount: 1000, currency: "EUR", created_date: created },
        "UAH",
        rates,
      ),
      {
        amount: 45000,
        currency: "UAH",
        original: {
          amount: 1000,
          currency: "EUR",
          rate: 45,
          rateDate: "2026-11-27",
        },
      },
    );

    // Paid in the new main currency: back to a plain record.
    assert.deepEqual(
      rebaseRecordMoney(
        {
          amount: 1000,
          currency: "EUR",
          original: {
            amount: 45000,
            currency: "UAH",
            rate: 1 / 45,
            rateDate: "2026-11-27",
          },
          created_date: created,
        },
        "UAH",
        undefined,
      ),
      { amount: 45000, currency: "UAH", original: undefined },
    );
  });
});
