import "../../register-aliases";
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "crypto";
import { DATA_ENCRYPTION_KEY_ENV, isEncrypted } from "@/security/data-crypto";
import { ITransactionRecordStored } from "@/db/schema/transaction.schema";
import {
  decodeTransaction,
  encodeField,
  encodeTransaction,
} from "./transaction.codec";

describe("transaction codec", () => {
  before(() => {
    process.env[DATA_ENCRYPTION_KEY_ENV] = randomBytes(32).toString("base64");
  });

  const transaction = {
    id: 1,
    amount: 4_550,
    currency: "EUR",
    category: "Health",
    original: {
      amount: 5_000,
      currency: "USD",
      rate: 0.91,
      rateDate: "2026-12-01",
    },
    created_date: new Date("2026-12-01T10:00:00Z"),
  };

  it("encrypts amount, category and original, keeps date and currency for queries", () => {
    const stored = encodeTransaction(transaction);

    assert.ok(isEncrypted(stored.amount));
    assert.ok(isEncrypted(stored.category));
    assert.ok(isEncrypted(stored.original));
    assert.equal(stored.currency, "EUR");
    assert.equal(stored.created_date, transaction.created_date);
    assert.ok(!JSON.stringify(stored).includes("Health"));
    assert.ok(!JSON.stringify(stored).includes("4550"));
  });

  it("decodes back to the same record", () => {
    const stored = {
      ...encodeTransaction(transaction),
      key: "1:1",
      type: "expense" as const,
    };
    assert.deepEqual(decodeTransaction(stored), {
      ...transaction,
      key: "1:1",
      type: "expense",
    });
  });

  it("reads records saved before encryption", () => {
    const legacy: ITransactionRecordStored = {
      id: 2,
      key: "1:1",
      type: "income",
      amount: 100_000,
      currency: "EUR",
      category: "Salary",
      created_date: new Date(),
    };
    const decoded = decodeTransaction(legacy);
    assert.equal(decoded.amount, 100_000);
    assert.equal(decoded.category, "Salary");
    assert.equal(decoded.original, undefined);
  });

  it("encrypts only sensitive fields in partial updates", () => {
    assert.ok(isEncrypted(encodeField("amount", 10)));
    assert.ok(isEncrypted(encodeField("category", "Cafe")));
    assert.equal(encodeField("currency", "USD"), "USD");
  });
});
