import { collections } from "./collections";

export async function ensureAllIndexes(): Promise<void> {
  await Promise.all([
    collections.transactions.createIndex({ key: 1, type: 1 }),
    collections.transactions.createIndex({
      key: 1,
      type: 1,
      created_date: 1,
    }),
    collections.reminderJobs.createIndex({ status: 1, runAt: 1 }),
    collections.reminderJobs.createIndex(
      { key: 1, type: 1, scheduleType: 1 },
      { unique: true },
    ),
    collections.sessions.createIndex({ key: 1 }),
    collections.fxRates.createIndex(
      { base: 1, quote: 1, date: 1 },
      { unique: true },
    ),
  ]);
}
