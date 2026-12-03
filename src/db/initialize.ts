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
    collections.ingestTokens.createIndex({ tokenHash: 1 }, { unique: true }),
    collections.ingestTokens.createIndex({ key: 1 }, { unique: true }),
    collections.ingestEvents.createIndex(
      { key: 1, fingerprint: 1 },
      { unique: true },
    ),
    collections.ingestEvents.createIndex({ key: 1, transactionId: 1 }),
    collections.ingestEvents.createIndex(
      { createdAt: 1 },
      { expireAfterSeconds: 7 * 24 * 60 * 60 },
    ),
    collections.merchantCategories.createIndex(
      { key: 1, merchantHash: 1 },
      {
        unique: true,
        partialFilterExpression: { merchantHash: { $exists: true } },
      },
    ),
    collections.merchantCategories.createIndex({ key: 1 }),
    collections.reminderJobs.createIndex({ key: 1 }),
    collections.budgetAlerts.createIndex(
      { key: 1, month: 1, categoryHash: 1 },
      { unique: true },
    ),
    collections.budgetAlerts.createIndex(
      { updatedAt: 1 },
      { expireAfterSeconds: 70 * 24 * 60 * 60 },
    ),
  ]);
}
