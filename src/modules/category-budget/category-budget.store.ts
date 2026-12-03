import { MongoServerError } from "mongodb";
import { collections } from "@/db/collections";
import { IBudgetAlertStore } from "./category-budget.service";

const isDuplicateKeyError = (error: unknown) =>
  error instanceof MongoServerError && error.code === 11000;

export const mongoBudgetAlertStore: IBudgetAlertStore = {
  async raise(key, month, categoryHash, level) {
    try {
      // Atomic: when two expenses land at once, only one of them warns.
      const result = await collections.budgetAlerts.updateOne(
        { key, month, categoryHash, level: { $lt: level } },
        { $set: { level, updatedAt: new Date() } },
        { upsert: true },
      );
      return result.modifiedCount > 0 || result.upsertedCount > 0;
    } catch (error) {
      // The document exists with this level or higher.
      if (isDuplicateKeyError(error)) {
        return false;
      }
      throw error;
    }
  },
  async lower(key, month, categoryHash, level) {
    if (level <= 0) {
      await collections.budgetAlerts.deleteOne({ key, month, categoryHash });
      return;
    }

    await collections.budgetAlerts.updateOne(
      { key, month, categoryHash, level: { $gt: level } },
      { $set: { level, updatedAt: new Date() } },
    );
  },
  async reset(key, month, categoryHash) {
    await collections.budgetAlerts.deleteOne({ key, month, categoryHash });
  },
};
