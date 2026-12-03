import "../register-aliases";
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "crypto";
import {
  assertDataEncryptionConfigured,
  DATA_ENCRYPTION_KEY_ENV,
  decryptString,
  decryptValue,
  encryptString,
  encryptValue,
  isEncrypted,
  lookupHash,
} from "./data-crypto";

const KEY = randomBytes(32).toString("base64");

describe("data-crypto", () => {
  beforeEach(() => {
    process.env[DATA_ENCRYPTION_KEY_ENV] = KEY;
  });

  it("round-trips numbers, strings and objects", () => {
    for (const value of [
      0,
      12_345,
      -50,
      "Cafe",
      "Кафе ☕",
      { amount: 1, currency: "USD" },
    ]) {
      const encrypted = encryptValue(value);
      assert.ok(isEncrypted(encrypted));
      assert.deepEqual(decryptValue(encrypted), value);
    }
  });

  it("never stores the plain value and uses a fresh IV each time", () => {
    const a = encryptValue(123456);
    const b = encryptValue(123456);
    assert.notEqual(a, b);
    assert.ok(!a.includes("123456"));
  });

  it("returns legacy plain values unchanged", () => {
    assert.equal(decryptValue(4500), 4500);
    assert.equal(decryptValue("Products"), "Products");
    assert.deepEqual(decryptValue({ amount: 1 }), { amount: 1 });
  });

  it("rejects tampered ciphertext", () => {
    const encrypted = encryptString("secret");
    const parts = encrypted.split(":");
    const content = Buffer.from(parts[4], "base64url");
    content[0] ^= 1;
    parts[4] = content.toString("base64url");
    assert.throws(() => decryptString(parts.join(":")));
  });

  it("cannot decrypt with another key", () => {
    const encrypted = encryptValue(42);
    process.env[DATA_ENCRYPTION_KEY_ENV] = randomBytes(32).toString("base64");
    assert.throws(() => decryptValue(encrypted));
  });

  it("accepts a hex key", () => {
    process.env[DATA_ENCRYPTION_KEY_ENV] = randomBytes(32).toString("hex");
    assert.equal(decryptValue(encryptValue(7)), 7);
  });

  it("refuses a missing or short key", () => {
    delete process.env[DATA_ENCRYPTION_KEY_ENV];
    assert.throws(() => assertDataEncryptionConfigured(), /not set/);
    process.env[DATA_ENCRYPTION_KEY_ENV] = "too-short";
    assert.throws(() => assertDataEncryptionConfigured(), /32 random bytes/);
  });

  it("lookupHash is stable for a key and hides the value", () => {
    assert.equal(lookupHash("merchant:lidl"), lookupHash("merchant:lidl"));
    assert.notEqual(lookupHash("merchant:lidl"), lookupHash("merchant:aldi"));
    assert.ok(!lookupHash("merchant:lidl").includes("lidl"));
    assert.ok(!lookupHash("merchant:lidl").includes(":"));

    const before = lookupHash("merchant:lidl");
    process.env[DATA_ENCRYPTION_KEY_ENV] = randomBytes(32).toString("base64");
    assert.notEqual(lookupHash("merchant:lidl"), before);
  });
});
