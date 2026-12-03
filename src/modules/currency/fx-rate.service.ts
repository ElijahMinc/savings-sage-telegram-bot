import axios from "axios";

/** One daily rate: 1 `base` = `rate` `quote`. */
export interface IFxRateRow {
  date: string;
  base: string;
  quote: string;
  rate: number;
}

export interface IFxRateStore {
  get(base: string, quote: string, date: string): Promise<number | null>;
  set(row: IFxRateRow): Promise<void>;
}

export type FxRatesFetcher = (input: {
  base: string;
  quote: string;
  from: string;
  to: string;
}) => Promise<IFxRateRow[]>;

export class FxRateUnavailableError extends Error {
  constructor(base: string, quote: string, date: string) {
    super(`Exchange rate ${base}->${quote} for ${date} is unavailable`);
    this.name = "FxRateUnavailableError";
  }
}

const FX_API_URL =
  process.env.FX_RATES_API_URL ?? "https://api.frankfurter.dev/v2";

/** Look this many days back so weekends and holidays still find a rate. */
const LOOKBACK_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

export const toRateDate = (date: Date) => date.toISOString().slice(0, 10);

const addDays = (day: string, days: number) =>
  toRateDate(new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS));

/** Frankfurter (ECB and other central banks), free and without an API key. */
export const frankfurterFetcher: FxRatesFetcher = async ({
  base,
  quote,
  from,
  to,
}) => {
  const { data } = await axios.get<IFxRateRow[]>(`${FX_API_URL}/rates`, {
    params: { base, quotes: quote, from, to },
    timeout: 10_000,
  });

  if (!Array.isArray(data)) {
    return [];
  }

  return data.filter(
    (row) =>
      row?.quote === quote &&
      typeof row.date === "string" &&
      typeof row.rate === "number" &&
      row.rate > 0,
  );
};

export class FxRateService {
  private readonly memory = new Map<string, number>();

  constructor(
    private readonly fetcher: FxRatesFetcher,
    private readonly store?: IFxRateStore,
  ) {}

  private cacheKey(base: string, quote: string, day: string) {
    return `${base}:${quote}:${day}`;
  }

  /**
   * Rates for every day in [from, to]. A day without its own rate (weekend,
   * holiday, not published yet) gets the closest earlier one.
   */
  async getDailyRates(
    base: string,
    quote: string,
    from: Date,
    to: Date,
  ): Promise<Map<string, number>> {
    const firstDay = toRateDate(from);
    const lastDay = toRateDate(to);
    const result = new Map<string, number>();

    if (base === quote) {
      for (let day = firstDay; day <= lastDay; day = addDays(day, 1)) {
        result.set(day, 1);
      }
      return result;
    }

    let rows: IFxRateRow[];

    try {
      rows = await this.fetcher({
        base,
        quote,
        from: addDays(firstDay, -LOOKBACK_DAYS),
        to: lastDay,
      });
    } catch (error) {
      console.error(`Failed to fetch ${base}->${quote} rates:`, error);
      throw new FxRateUnavailableError(base, quote, lastDay);
    }

    const sorted = [...rows].sort((a, b) => a.date.localeCompare(b.date));

    if (!sorted.length) {
      throw new FxRateUnavailableError(base, quote, lastDay);
    }

    let index = 0;
    let current: number | null = null;

    for (let day = firstDay; day <= lastDay; day = addDays(day, 1)) {
      while (index < sorted.length && sorted[index].date <= day) {
        current = sorted[index].rate;
        index += 1;
      }

      // Before the first published rate, fall back to the earliest one.
      result.set(day, current ?? sorted[0].rate);
    }

    return result;
  }

  /** Rate for one day: memory, then the database, then the API. */
  async getRate(base: string, quote: string, date: Date): Promise<number> {
    if (base === quote) {
      return 1;
    }

    const day = toRateDate(date);
    const key = this.cacheKey(base, quote, day);
    const cached = this.memory.get(key);

    if (cached != null) {
      return cached;
    }

    const stored = await this.store?.get(base, quote, day).catch(() => null);

    if (stored != null) {
      this.memory.set(key, stored);
      return stored;
    }

    const rates = await this.getDailyRates(base, quote, date, date);
    const rate = rates.get(day);

    if (rate == null) {
      throw new FxRateUnavailableError(base, quote, day);
    }

    this.memory.set(key, rate);

    // Today's rate may not be published yet, so only past days are stored.
    if (day < toRateDate(new Date())) {
      await this.store
        ?.set({ base, quote, date: day, rate })
        .catch((error) => console.error("Failed to cache FX rate:", error));
    }

    return rate;
  }
}

/** Converts minor units with a rate, rounding to the nearest minor unit. */
export const convertMinorUnits = (amount: number, rate: number) =>
  Math.round(amount * rate);
