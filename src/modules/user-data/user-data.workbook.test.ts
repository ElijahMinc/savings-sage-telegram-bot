import "../../register-aliases";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import XLSX from "xlsx";
import { buildUserDataWorkbook } from "./user-data.workbook";

describe("user data export workbook", () => {
  const buffer = buildUserDataWorkbook({
    transactions: [
      {
        id: 1,
        key: "10:10",
        type: "expense",
        amount: 1_250,
        currency: "EUR",
        category: "Cafe",
        original: {
          amount: 1_400,
          currency: "USD",
          rate: 0.89,
          rateDate: "2026-12-01",
        },
        created_date: new Date("2026-12-01T09:30:00Z"),
      },
    ],
    sessions: [
      {
        key: "10:10",
        data: { monthlySavingsGoal: 30_000, baseCurrency: "EUR" },
      },
    ],
    reminders: [],
    phoneLinks: [
      {
        key: "10:10",
        tokenHash: "SECRET_TOKEN_HASH",
        chatId: 10,
        createdAt: new Date("2026-11-01T00:00:00Z"),
      },
    ],
    merchantCategories: [
      {
        key: "10:10",
        merchant: "lidl",
        category: "Products",
        updatedAt: new Date(),
      },
    ],
    recurringPayments: [
      {
        key: "10:10",
        title: "Rent",
        amount: 80_000,
        currency: "EUR",
        category: "Home",
        schedule: { frequency: "monthly", day: 1 },
        status: "active",
        nextDueDate: "2027-01-01",
        createdAt: new Date("2026-12-01T00:00:00Z"),
      },
    ],
  });
  const wb = XLSX.read(buffer, { type: "buffer" });

  it("has a sheet per kind of data", () => {
    assert.deepEqual(wb.SheetNames, [
      "Transactions",
      "Settings",
      "Reminders",
      "Phone import",
      "Recurring payments",
    ]);
  });

  it("exports recurring payments in main units", () => {
    const [row] = XLSX.utils.sheet_to_json<Record<string, unknown>>(
      wb.Sheets["Recurring payments"],
    );
    assert.equal(row.Name, "Rent");
    assert.equal(row.Amount, 800);
    assert.equal(row.Frequency, "monthly");
    assert.equal(row["Next date"], "2027-01-01");
  });

  it("exports amounts in main units with the paid currency", () => {
    const [row] = XLSX.utils.sheet_to_json<Record<string, unknown>>(
      wb.Sheets.Transactions,
    );
    assert.equal(row.Amount, 12.5);
    assert.equal(row.Category, "Cafe");
    assert.equal(row["Paid amount"], 14);
    assert.equal(row["Paid currency"], "USD");
    assert.equal(row.Date, "2026-12-01 09:30:00");
  });

  it("exports settings and remembered merchants", () => {
    const [settings] = XLSX.utils.sheet_to_json<Record<string, unknown>>(
      wb.Sheets.Settings,
    );
    assert.equal(settings["Monthly savings goal"], 300);
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(
      wb.Sheets["Phone import"],
    );
    assert.equal(rows.length, 2);
    assert.equal(rows[1].Merchant, "lidl");
  });

  it("never includes the phone link token hash", () => {
    const all = wb.SheetNames.map((name) =>
      XLSX.utils.sheet_to_csv(wb.Sheets[name]),
    ).join("\n");
    assert.ok(!all.includes("SECRET_TOKEN_HASH"));
  });
});
