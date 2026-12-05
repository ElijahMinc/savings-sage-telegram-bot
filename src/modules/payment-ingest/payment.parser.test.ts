import "../../register-aliases";
import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import {
  PHONE_AMOUNT_REGEX,
  findMoneyInText,
  normalizeIngestPayload,
  normalizeMerchant,
  parseAmountField,
  parseLooseNumber,
} from "./payment.parser";
import { buildImportedPaymentMessage } from "./payment-ingest.messages";

describe("parseLooseNumber", () => {
  it("reads both decimal styles and thousands", () => {
    assert.equal(parseLooseNumber("4,50"), 450);
    assert.equal(parseLooseNumber("4.5"), 450);
    assert.equal(parseLooseNumber("1.234,56"), 123456);
    assert.equal(parseLooseNumber("1,234.56"), 123456);
    assert.equal(parseLooseNumber("1 234"), 123400);
    assert.equal(parseLooseNumber("1.234"), 123400);
    assert.equal(parseLooseNumber("12"), 1200);
  });

  it("rejects non-numbers and zero", () => {
    assert.equal(parseLooseNumber("abc"), null);
    assert.equal(parseLooseNumber("0"), null);
    assert.equal(parseLooseNumber("1,2,3,4"), null);
  });
});

describe("parseAmountField (iPhone Shortcuts)", () => {
  it("reads locale-formatted amounts", () => {
    assert.deepEqual(parseAmountField("€4,50"), {
      amount: 450,
      currency: "EUR",
    });
    assert.deepEqual(parseAmountField("4,50 €"), {
      amount: 450,
      currency: "EUR",
    });
    assert.deepEqual(parseAmountField("US$12.00"), {
      amount: 1200,
      currency: "USD",
    });
    assert.deepEqual(parseAmountField("£1,234.50"), {
      amount: 123450,
      currency: "GBP",
    });
    assert.deepEqual(parseAmountField("12,30 UAH"), {
      amount: 1230,
      currency: "UAH",
    });
  });

  it("reads plain numbers without a currency", () => {
    assert.deepEqual(parseAmountField("12.5"), { amount: 1250 });
    assert.deepEqual(parseAmountField(7.25), { amount: 725 });
    assert.equal(parseAmountField(""), null);
    assert.equal(parseAmountField(undefined), null);
  });
});

describe("findMoneyInText (Android notifications)", () => {
  it("finds the amount in typical payment notifications", () => {
    assert.deepEqual(findMoneyInText("€4.50 with Visa •••• 1234"), {
      amount: 450,
      currency: "EUR",
    });
    assert.deepEqual(
      findMoneyInText("Compra de 12,50 EUR em PINGO DOCE com cartão 1234"),
      { amount: 1250, currency: "EUR" },
    );
    assert.deepEqual(findMoneyInText("Card 1234 €4.50 at Lidl"), {
      amount: 450,
      currency: "EUR",
    });
    assert.deepEqual(findMoneyInText("Оплата 350,00 UAH Сільпо"), {
      amount: 35000,
      currency: "UAH",
    });
  });

  it("ignores text without money", () => {
    assert.equal(findMoneyInText("Your card is ready to use"), null);
    assert.equal(findMoneyInText("Order 1234 for you"), null);
  });
});

describe("normalizeIngestPayload", () => {
  it("handles the phone payload: amount and merchant", () => {
    const result = normalizeIngestPayload({
      amount: "€4,50",
      merchant: "Pingo Doce",
    });

    assert.ok(!("error" in result));
    assert.equal(result.amount, 450);
    assert.equal(result.currency, "EUR");
    assert.equal(result.merchant, "Pingo Doce");
    assert.equal(result.type, "expense");
  });

  it("works with the amount only", () => {
    const result = normalizeIngestPayload({ amount: "12,30 UAH" });

    assert.ok(!("error" in result));
    assert.equal(result.amount, 1230);
    assert.equal(result.merchant, undefined);
  });

  it("rejects any other field without reading it", () => {
    assert.deepEqual(
      normalizeIngestPayload({ amount: "€4,50", card: "Visa •••• 1234" }),
      { error: "unexpected_fields", fields: ["card"] },
    );
    assert.deepEqual(
      normalizeIngestPayload({ title: "Wallet", text: "€4.50 Visa 1234" }),
      { error: "unexpected_fields", fields: ["title", "text"] },
    );
  });

  it("rejects amounts that look like card digits", () => {
    for (const amount of ["•• 1234 €4.50", "4111 1111 1111 1111", "*1234"]) {
      assert.deepEqual(normalizeIngestPayload({ amount }), {
        error: "card_data",
      });
    }
  });

  it("cuts card fragments from the merchant name", () => {
    const result = normalizeIngestPayload({
      amount: "€4,50",
      merchant: "Pingo Doce Visa •••• 1234",
    });

    assert.ok(!("error" in result));
    assert.equal(result.merchant, "Pingo Doce");
    assert.ok(!JSON.stringify(result).includes("1234"));
  });

  it("lets an explicit currency and type win", () => {
    const result = normalizeIngestPayload({
      amount: "100",
      currency: "pln",
      type: "income",
    });

    assert.ok(!("error" in result));
    assert.equal(result.currency, "PLN");
    assert.equal(result.type, "income");
  });

  it("reports a missing amount", () => {
    assert.deepEqual(normalizeIngestPayload({ merchant: "Lidl" }), {
      error: "amount_not_found",
    });
  });
});

describe("on-device amount regex", () => {
  const extract = (text: string) =>
    text.match(new RegExp(PHONE_AMOUNT_REGEX))?.[0] ?? null;

  it("takes only the amount, never card digits", () => {
    assert.equal(extract("€4.50 with Visa •••• 1234"), "€4.50");
    assert.equal(extract("Visa •• 1234 €4.50"), "€4.50");
    assert.equal(
      extract("Compra de 12,50 EUR em PINGO DOCE com cartão 1234"),
      "12,50 EUR",
    );
    assert.equal(extract("1234 4,50 EUR"), "4,50 EUR");
    assert.equal(extract("Оплата 1 350,00 UAH"), "1 350,00 UAH");
    assert.equal(extract("Card 1234 added"), null);
  });

  it("finds totals in receipts and bank SMS", () => {
    assert.equal(
      extract("Thanks for riding with Bolt! Total €8.40 Visa •••• 1234"),
      "€8.40",
    );
    assert.equal(
      extract("Banco: compra 23,15 EUR BOLT.EU cartao 1234 em 05-12"),
      "23,15 EUR",
    );
  });

  it("produces amounts the server accepts", () => {
    const result = normalizeIngestPayload({
      amount: extract("Paid £1,234.56 at Tesco, card •• 9876"),
    });

    assert.ok(!("error" in result));
    assert.equal(result.amount, 123456);
    assert.equal(result.currency, "GBP");
  });
});

describe("imported payment message", () => {
  it("shows merchant, money and category buttons", () => {
    const { text, keyboard } = buildImportedPaymentMessage({
      transaction: {
        id: 1,
        amount: 1080,
        currency: "EUR",
        original: {
          amount: 1200,
          currency: "USD",
          rate: 0.9,
          rateDate: "2026-12-03",
        },
        category: "Other",
        created_date: new Date(),
      },
      type: "expense",
      merchant: "Starbucks",
      rememberedCategory: false,
      categories: ["Cafe", "Products", "Other"],
    });

    assert.match(text, /💳 Starbucks\n/);
    assert.match(text, /-12\.00 USD \(≈10\.80 EUR\) — #Other/);
    assert.match(text, /remember it for Starbucks/);
    const buttons = keyboard.reply_markup.inline_keyboard.flat();
    assert.deepEqual(
      buttons.map((button) =>
        "callback_data" in button ? button.callback_data : "",
      ),
      ["ing_c:1:0", "ing_c:1:1", "ing_c:1:2", "ing_del:1"],
    );
  });

  it("normalizes merchant names for matching", () => {
    assert.equal(
      normalizeMerchant("PINGO DOCE  Lisboa, Lda."),
      "pingo doce lisboa lda",
    );
  });
});
