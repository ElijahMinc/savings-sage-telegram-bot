import "../../register-aliases";
import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { isSamePayment, namesMatch } from "./recurring-match";

describe("namesMatch", () => {
  it("matches merchant names written differently", () => {
    assert.equal(namesMatch("Netflix", "NETFLIX.COM"), true);
    assert.equal(namesMatch("Spotify Premium", "Spotify AB"), true);
    assert.equal(namesMatch("Gym", "McFit Gym Berlin"), true);
  });

  it("does not match unrelated names", () => {
    assert.equal(namesMatch("Netflix", "Lidl"), false);
    assert.equal(namesMatch("Rent", ""), false);
    assert.equal(namesMatch("TV", "TVG Store"), false);
  });
});

describe("isSamePayment", () => {
  const recurring = { title: "Netflix", amount: 1_299, currency: "EUR" };

  it("needs the same money", () => {
    assert.equal(
      isSamePayment(recurring, {
        amount: 1_299,
        currency: "EUR",
        merchant: "NETFLIX.COM",
      }),
      true,
    );
    assert.equal(
      isSamePayment(recurring, {
        amount: 1_399,
        currency: "EUR",
        merchant: "NETFLIX.COM",
      }),
      false,
    );
    assert.equal(
      isSamePayment(recurring, {
        amount: 1_299,
        currency: "USD",
        merchant: "NETFLIX.COM",
      }),
      false,
    );
  });

  it("matches on money alone when the phone sent no merchant", () => {
    assert.equal(
      isSamePayment(recurring, { amount: 1_299, currency: "EUR" }),
      true,
    );
  });

  it("does not match the same amount at another merchant", () => {
    assert.equal(
      isSamePayment(recurring, {
        amount: 1_299,
        currency: "EUR",
        merchant: "Lidl",
      }),
      false,
    );
  });
});
