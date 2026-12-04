import { collections } from "@/db/collections";
import { transactionService } from "@/modules/transaction";
import { SessionData } from "@/types/app-context.interface";
import {
  convertMinorUnits,
  frankfurterFetcher,
  FxRateService,
  IFxRateStore,
} from "./fx-rate.service";
import {
  buildRecordMoney,
  getBaseCurrency,
  getPaidMoney,
  rebaseRecordMoney,
} from "./money";

const mongoFxRateStore: IFxRateStore = {
  async get(base, quote, date) {
    const row = await collections.fxRates.findOne({ base, quote, date });
    return row?.rate ?? null;
  },
  async set(row) {
    await collections.fxRates.updateOne(
      { base: row.base, quote: row.quote, date: row.date },
      { $set: row },
      { upsert: true },
    );
  },
};

export const fxRateService = new FxRateService(
  frankfurterFetcher,
  mongoFxRateStore,
);

type SessionMoneyField =
  | "monthlySavingsGoal"
  | "savingsGoalExtraAmount"
  | "savingsGoalCarryoverAmount";

const SESSION_MONEY_FIELDS: SessionMoneyField[] = [
  "monthlySavingsGoal",
  "savingsGoalExtraAmount",
  "savingsGoalCarryoverAmount",
];

export class CurrencyService {
  /** Amount fields for a new record typed in `currency`. */
  async toRecordMoney(
    session: SessionData,
    amount: number,
    currency: string,
    date = new Date(),
  ) {
    return buildRecordMoney({
      amount,
      currency,
      baseCurrency: getBaseCurrency(session),
      date,
      fx: fxRateService,
    });
  }

  /**
   * Switches the main currency: every record is re-expressed with the rate
   * of its own date, and savings goals and budgets with today's rate. Returns the session
   * fields to apply; nothing is written if a rate is missing.
   */
  async changeBaseCurrency(
    key: string,
    session: SessionData,
    newBase: string,
  ): Promise<Partial<SessionData>> {
    const oldBase = getBaseCurrency(session);
    const records = await transactionService.getAllByKey(key);

    const rangesByCurrency = new Map<string, { from: Date; to: Date }>();

    for (const record of records) {
      const { currency } = getPaidMoney(record);

      if (currency === newBase) {
        continue;
      }

      const date = new Date(record.created_date);
      const range = rangesByCurrency.get(currency);

      if (!range) {
        rangesByCurrency.set(currency, { from: date, to: date });
      } else {
        if (date < range.from) range.from = date;
        if (date > range.to) range.to = date;
      }
    }

    const ratesByCurrency = new Map<string, Map<string, number>>();

    for (const [currency, range] of rangesByCurrency) {
      ratesByCurrency.set(
        currency,
        await fxRateService.getDailyRates(
          currency,
          newBase,
          range.from,
          range.to,
        ),
      );
    }

    const sessionRate =
      oldBase === newBase
        ? 1
        : await fxRateService.getRate(oldBase, newBase, new Date());

    const updates = records.map((record) => ({
      type: record.type,
      id: record.id,
      update: rebaseRecordMoney(
        record,
        newBase,
        ratesByCurrency.get(getPaidMoney(record).currency),
      ),
    }));

    await transactionService.bulkUpdateMoney(key, updates);

    const patch: Partial<SessionData> = { baseCurrency: newBase };

    for (const field of SESSION_MONEY_FIELDS) {
      const value = session[field];

      if (typeof value === "number") {
        patch[field] = convertMinorUnits(value, sessionRate);
      }
    }

    if (session.categoryBudgets?.length) {
      patch.categoryBudgets = session.categoryBudgets.map((budget) => ({
        ...budget,
        limit: Math.max(convertMinorUnits(budget.limit, sessionRate), 1),
      }));
    }

    if (!session.inputCurrency || session.inputCurrency === oldBase) {
      patch.inputCurrency = newBase;
    }

    return patch;
  }
}

export const currencyService = new CurrencyService();
