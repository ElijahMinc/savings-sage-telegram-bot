import "../register-aliases";
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "crypto";
import { DATA_ENCRYPTION_KEY_ENV, isEncrypted } from "@/security/data-crypto";
import { decodeSessionData, encodeSessionData } from "./session.codec";

describe("session codec", () => {
  before(() => {
    process.env[DATA_ENCRYPTION_KEY_ENV] = randomBytes(32).toString("base64");
  });

  it("stores the whole session as one encrypted value", () => {
    const data = {
      monthlySavingsGoal: 50_000,
      timezone: "Europe/Lisbon",
      baseCurrency: "EUR",
    };
    const stored = encodeSessionData(data);

    assert.deepEqual(Object.keys(stored), ["enc"]);
    assert.ok(isEncrypted(stored.enc));
    assert.deepEqual(decodeSessionData(stored), data);
  });

  it("reads legacy plain sessions and empty ones", () => {
    assert.deepEqual(decodeSessionData({ monthlySavingsGoal: 1 }), {
      monthlySavingsGoal: 1,
    });
    assert.deepEqual(decodeSessionData(undefined), {});
  });
});
