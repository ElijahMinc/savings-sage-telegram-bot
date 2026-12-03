import "../../register-aliases";
import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import {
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
  it("handles the iPhone payload", () => {
    const result = normalizeIngestPayload({
      amount: "€4,50",
      merchant: "Pingo Doce",
      card: "Visa",
    });

    assert.ok(!("error" in result));
    assert.equal(result.amount, 450);
    assert.equal(result.currency, "EUR");
    assert.equal(result.merchant, "Pingo Doce");
    assert.equal(result.card, "Visa");
    assert.equal(result.type, "expense");
  });

  it("handles the Android payload: title is the merchant", () => {
    const result = normalizeIngestPayload({
      title: "Pingo Doce",
      text: "€4.50 with Visa •••• 1234",
    });

    assert.ok(!("error" in result));
    assert.equal(result.amount, 450);
    assert.equal(result.currency, "EUR");
    assert.equal(result.merchant, "Pingo Doce");
  });

  it("does not use a title with the amount as the merchant", () => {
    const result = normalizeIngestPayload({ title: "Paid €3.20" });

    assert.ok(!("error" in result));
    assert.equal(result.amount, 320);
    assert.equal(result.merchant, undefined);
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

  it("reports what it got when there is no amount", () => {
    assert.deepEqual(
      normalizeIngestPayload({ title: "Wallet", text: "Hello" }),
      {
        error: "amount_not_found",
        raw: "Wallet | Hello",
      },
    );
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
      card: "Visa",
      rememberedCategory: false,
      categories: ["Cafe", "Products", "Other"],
    });

    assert.match(text, /Starbucks · Visa/);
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
