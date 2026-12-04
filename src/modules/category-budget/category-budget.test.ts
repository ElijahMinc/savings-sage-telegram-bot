import "../../register-aliases";
import { strict as assert } from "node:assert";
import { describe, it, beforeEach } from "node:test";
import { randomBytes } from "crypto";
import { DATA_ENCRYPTION_KEY_ENV } from "@/security/data-crypto";
import {
  buildBudgetAlertMessage,
  findCategoryBudget,
  getBudgetAlertLevel,
  parseBudgetCommandInput,
  removeCategoryBudget,
  sanitizeCategoryBudgets,
  sumCategorySpent,
  upsertCategoryBudget,
} from "./category-budget";
import {
  CategoryBudgetService,
  IBudgetAlertStore,
} from "./category-budget.service";

process.env[DATA_ENCRYPTION_KEY_ENV] = randomBytes(32).toString("base64");

describe("getBudgetAlertLevel", () => {
  it("warns from 70% and flags spending over the limit", () => {
    assert.equal(getBudgetAlertLevel(6999, 10000), 0);
    assert.equal(getBudgetAlertLevel(7000, 10000), 70);
    assert.equal(getBudgetAlertLevel(10000, 10000), 70);
    assert.equal(getBudgetAlertLevel(10001, 10000), 100);
    assert.equal(getBudgetAlertLevel(500, 0), 0);
  });
});

describe("budget list helpers", () => {
  it("matches categories ignoring case and #", () => {
    const budgets = [{ category: "Cafe", limit: 100 }];
    assert.equal(findCategoryBudget(budgets, "#cafe ")?.limit, 100);
    assert.equal(findCategoryBudget(budgets, "Products"), null);
    assert.equal(findCategoryBudget(undefined, "Cafe"), null);
  });

  it("replaces a budget for the same category", () => {
    const budgets = upsertCategoryBudget(
      [
        { category: "Cafe", limit: 100 },
        { category: "Home", limit: 5 },
      ],
      { category: "CAFE", limit: 200 },
    );
    assert.deepEqual(budgets, [
      { category: "CAFE", limit: 200 },
      { category: "Home", limit: 5 },
    ]);
  });

  it("removes a budget", () => {
    const { budgets, removed } = removeCategoryBudget(
      [{ category: "Cafe", limit: 100 }],
      "cafe",
    );
    assert.deepEqual(budgets, []);
    assert.equal(removed?.category, "Cafe");
  });

  it("sums labels that differ only in case", () => {
    assert.equal(
      sumCategorySpent(
        [
          { category: "Cafe", total: 100 },
          { category: "cafe", total: 50 },
          { category: "Home", total: 7 },
        ],
        "CAFE",
      ),
      150,
    );
  });

  it("drops malformed stored budgets", () => {
    assert.equal(sanitizeCategoryBudgets("x"), undefined);
    assert.equal(sanitizeCategoryBudgets([]), undefined);
    assert.deepEqual(
      sanitizeCategoryBudgets([
        { category: "Cafe", limit: 100 },
        { category: "", limit: 100 },
        { category: "Home", limit: -1 },
        { category: "Fun", limit: Number.NaN },
        null,
      ]),
      [{ category: "Cafe", limit: 100 }],
    );
  });
});

describe("parseBudgetCommandInput", () => {
  it("reads every form", () => {
    assert.deepEqual(parseBudgetCommandInput(""), { action: "show" });
    assert.deepEqual(parseBudgetCommandInput("Cafe 150"), {
      action: "set",
      category: "Cafe",
      amountText: "150",
    });
    assert.deepEqual(parseBudgetCommandInput("150,50 #Eating out"), {
      action: "set",
      category: "Eating out",
      amountText: "150,50",
    });
    assert.deepEqual(parseBudgetCommandInput("Home 1 200"), {
      action: "set",
      category: "Home",
      amountText: "1 200",
    });
    assert.deepEqual(parseBudgetCommandInput("Cafe off"), {
      action: "remove",
      category: "Cafe",
    });
    assert.deepEqual(parseBudgetCommandInput("Cafe"), { action: "invalid" });
    assert.deepEqual(parseBudgetCommandInput("150"), { action: "invalid" });
  });
});

describe("buildBudgetAlertMessage", () => {
  it("describes the warning and the overrun", () => {
    const warning = buildBudgetAlertMessage({
      category: "Cafe",
      spent: 7500,
      limit: 10000,
      level: 70,
      currency: "EUR",
    });
    assert.match(
      warning,
      /75% of the #Cafe budget is spent: 75\.00 EUR of 100\.00 EUR, 25\.00 EUR left/,
    );

    const exceeded = buildBudgetAlertMessage({
      category: "Cafe",
      spent: 12000,
      limit: 10000,
      level: 100,
      currency: "EUR",
    });
    assert.match(
      exceeded,
      /#Cafe is exceeded: 120\.00 EUR of 100\.00 EUR spent this month, 20\.00 EUR over/,
    );
  });
});

const memoryStore = (): IBudgetAlertStore & { levels: Map<string, number> } => {
  const levels = new Map<string, number>();
  const id = (key: string, month: string, hash: string) =>
    `${key}|${month}|${hash}`;

  return {
    levels,
    async raise(key, month, hash, level) {
      const current = levels.get(id(key, month, hash)) ?? 0;
      if (current >= level) return false;
      levels.set(id(key, month, hash), level);
      return true;
    },
    async lower(key, month, hash, level) {
      const current = levels.get(id(key, month, hash)) ?? 0;
      if (current > level) {
        if (level <= 0) levels.delete(id(key, month, hash));
        else levels.set(id(key, month, hash), level);
      }
    },
    async reset(key, month, hash) {
      levels.delete(id(key, month, hash));
    },
  };
};

describe("CategoryBudgetService.checkAfterExpense", () => {
  let spent: number;
  let store: ReturnType<typeof memoryStore>;
  let service: CategoryBudgetService;
  const session = {
    baseCurrency: "EUR",
    categoryBudgets: [{ category: "Cafe", limit: 10000 }],
  };
  const now = new Date(2026, 11, 3, 12);
  const check = (category = "cafe") =>
    service.checkAfterExpense({ key: "1:1", session, category, now });

  beforeEach(() => {
    spent = 0;
    store = memoryStore();
    service = new CategoryBudgetService(store, async () => [
      { category: "Cafe", total: spent },
      { category: "Home", total: 99999 },
    ]);
  });

  it("warns once at 70% and once over 100%", async () => {
    spent = 5000;
    assert.equal(await check(), null);

    spent = 7000;
    assert.match((await check()) ?? "", /70% of the #Cafe budget/);

    spent = 9000;
    assert.equal(await check(), null);

    spent = 10500;
    assert.match((await check()) ?? "", /exceeded/);

    spent = 11000;
    assert.equal(await check(), null);
  });

  it("jumps straight to the overrun warning", async () => {
    spent = 20000;
    assert.match((await check()) ?? "", /exceeded/);
    assert.equal(await check(), null);
  });

  it("warns again after spending went back down", async () => {
    spent = 8000;
    assert.ok(await check());
    spent = 1000;
    assert.equal(await check(), null);
    spent = 8000;
    assert.ok(await check());
  });

  it("starts over after the budget is reset", async () => {
    spent = 8000;
    assert.ok(await check());
    await service.resetAlerts("1:1", "CAFE", now);
    assert.ok(await check());
  });

  it("ignores categories without a budget", async () => {
    assert.equal(await check("Home"), null);
  });

  it("lists budgets with this month's spending", async () => {
    spent = 7500;
    const lines = await service.getStatusLines("1:1", session, now);
    assert.equal(lines.length, 1);
    assert.match(lines[0], /^#Cafe: 75\.00 EUR \/ 100\.00 EUR \(75%\)/);
  });
});
