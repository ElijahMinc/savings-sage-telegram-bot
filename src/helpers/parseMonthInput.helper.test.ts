import "../register-aliases";
import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { format } from "date-fns";
import { parseMonthInput } from "./parseMonthInput.helper";

const NOW = new Date(2026, 11, 3, 12);
const parsed = (input: string) => {
  const date = parseMonthInput(input, NOW);
  return date ? format(date, "yyyy-MM") : null;
};

describe("parseMonthInput", () => {
  it("accepts year-first and month-first formats", () => {
    assert.equal(parsed("2026-11"), "2026-11");
    assert.equal(parsed("11.2026"), "2026-11");
    assert.equal(parsed("3/2025"), "2025-03");
  });

  it("treats a bare month number as the latest past occurrence", () => {
    assert.equal(parsed("11"), "2026-11");
    assert.equal(parsed("12"), "2026-12");
    assert.equal(parsed("1"), "2026-01");
  });

  it("rejects future and invalid months", () => {
    assert.equal(parsed("2027-01"), null);
    assert.equal(parsed("13"), null);
    assert.equal(parsed("0"), null);
    assert.equal(parsed("november"), null);
  });
});
