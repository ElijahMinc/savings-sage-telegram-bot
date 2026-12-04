import { mongoDbClient } from "@/db/connection";
import {
  ExpenseReminderScheduleType,
  IExpenseReminderJob,
} from "@/db/schema/reminder-job.schema";
import { ObjectId, MongoServerError } from "mongodb";

export class ExpenseReminderRepository {
  private jobs = mongoDbClient.collection<IExpenseReminderJob>("reminder_jobs");

  private indexInitPromise: Promise<string[]> | null = null;

  private isNamespaceNotFoundError(error: unknown) {
    return (
      error instanceof MongoServerError &&
      (error.code === 26 || error.codeName === "NamespaceNotFound")
    );
  }

  async ensureIndexes() {
    if (!this.indexInitPromise) {
      this.indexInitPromise = (async () => {
        try {
          let existingIndexes: Awaited<ReturnType<typeof this.jobs.indexes>> =
            [];

          try {
            existingIndexes = await this.jobs.indexes();
          } catch (error) {
            if (!this.isNamespaceNotFoundError(error)) {
              throw error;
            }
          }

          const legacyUniqueIndex = existingIndexes.find((index) => {
            const keyNames = Object.keys(index.key ?? {});
            return (
              index.unique === true &&
              keyNames.length === 2 &&
              index.key?.key === 1 &&
              index.key?.type === 1
            );
          });

          if (legacyUniqueIndex?.name) {
            try {
              await this.jobs.dropIndex(legacyUniqueIndex.name);
            } catch (error) {
              if (!this.isNamespaceNotFoundError(error)) {
                throw error;
              }
            }
          }

          return Promise.all([
            this.jobs.createIndex({ status: 1, runAt: 1 }),
            this.jobs.createIndex({ key: 1, type: 1 }),
            this.jobs.createIndex(
              { key: 1, type: 1, scheduleType: 1 },
              { unique: true },
            ),
          ]);
        } catch (error) {
          this.indexInitPromise = null;
          throw error;
        }
      })();
    }

    await this.indexInitPromise;
  }

  async upsertExpensesTotalJob(input: {
    key: string;
    chatId: number;
    userId: number;
    maxAttempts?: number;
    scheduleType: ExpenseReminderScheduleType;
    runAt: Date;
  }) {
    const now = new Date();

    const result = await this.jobs.updateOne(
      {
        key: input.key,
        type: "expenses_total",
        scheduleType: input.scheduleType,
      },
      {
        $set: {
          chatId: input.chatId,
          userId: input.userId,
          status: "pending",
          runAt: input.runAt,
          scheduleType: input.scheduleType,
          attempts: 0,
          updatedAt: now,
        },
        $setOnInsert: {
          key: input.key,
          type: "expenses_total",
          maxAttempts: input.maxAttempts ?? 5,
          createdAt: now,
        },
        $unset: {
          timezone: "",
        },
      },
      { upsert: true },
    );

    return {
      created: result.upsertedCount > 0,
      updated: result.matchedCount > 0,
    };
  }

  /**
   * Creates the job only when it does not exist yet; an existing job (or
   * its schedule) is left as it is. True when the job was created.
   */
  async insertExpensesTotalJobIfMissing(input: {
    key: string;
    chatId: number;
    userId: number;
    maxAttempts?: number;
    scheduleType: ExpenseReminderScheduleType;
    runAt: Date;
  }) {
    const now = new Date();

    const result = await this.jobs.updateOne(
      {
        key: input.key,
        type: "expenses_total",
        scheduleType: input.scheduleType,
      },
      {
        $setOnInsert: {
          key: input.key,
          type: "expenses_total",
          scheduleType: input.scheduleType,
          chatId: input.chatId,
          userId: input.userId,
          status: "pending",
          runAt: input.runAt,
          attempts: 0,
          maxAttempts: input.maxAttempts ?? 5,
          createdAt: now,
          updatedAt: now,
        },
      },
      { upsert: true },
    );

    return result.upsertedCount > 0;
  }

  /** Moves a waiting job of this kind to a new time (e.g. new timezone). */
  async rescheduleJobByScheduleType(
    key: string,
    scheduleType: ExpenseReminderScheduleType,
    runAt: Date,
  ) {
    await this.jobs.updateOne(
      { key, type: "expenses_total", scheduleType, status: "pending" },
      { $set: { runAt, updatedAt: new Date() } },
    );
  }

  async claimNextDueJob(now: Date) {
    return this.jobs.findOneAndUpdate(
      { status: "pending", runAt: { $lte: now } },
      {
        $set: {
          status: "processing",
          lockedAt: now,
          updatedAt: now,
        },
        $inc: { attempts: 1 },
      },
      { sort: { runAt: 1 }, returnDocument: "after" },
    );
  }

  async markExecutedAndRescheduled(jobId: ObjectId, nextRunAt: Date) {
    await this.jobs.updateOne(
      { _id: jobId, status: "processing" },
      {
        $set: {
          status: "pending",
          runAt: nextRunAt,
          attempts: 0,
          updatedAt: new Date(),
        },
        $unset: { lockedAt: "", lastError: "", timezone: "" },
      },
    );
  }

  async syncPendingJobSchedule(
    jobId: ObjectId,
    input: {
      runAt: Date;
    },
  ) {
    await this.jobs.updateOne(
      { _id: jobId, status: "pending" },
      {
        $set: {
          runAt: input.runAt,
          updatedAt: new Date(),
        },
        $unset: {
          timezone: "",
        },
      },
    );
  }

  async markFailed(jobId: ObjectId, lastError: string) {
    await this.jobs.updateOne(
      { _id: jobId, status: "processing" },
      {
        $set: {
          status: "failed",
          updatedAt: new Date(),
          lastError,
        },
        $unset: { lockedAt: "", timezone: "" },
      },
    );
  }

  async rescheduleProcessingJob(
    jobId: ObjectId,
    input: {
      runAt: Date;
      lastError: string;
    },
  ) {
    await this.jobs.updateOne(
      { _id: jobId, status: "processing" },
      {
        $set: {
          status: "pending",
          runAt: input.runAt,
          updatedAt: new Date(),
          lastError: input.lastError,
        },
        $unset: { lockedAt: "", timezone: "" },
      },
    );
  }

  async disableExpensesTotalJobByKey(key: string) {
    const result = await this.jobs.deleteMany({
      key,
      type: "expenses_total",
    });

    return result.deletedCount > 0;
  }

  async disableExpensesTotalJobByScheduleType(
    key: string,
    scheduleType: ExpenseReminderScheduleType,
  ) {
    const result = await this.jobs.deleteOne({
      key,
      type: "expenses_total",
      scheduleType,
    });

    return result.deletedCount > 0;
  }

  async getExpensesTotalJobsByKey(key: string) {
    return this.jobs
      .find({
        key,
        type: "expenses_total",
        status: { $ne: "failed" },
      })
      .sort({ runAt: 1 })
      .toArray();
  }

  async getPendingTimezoneSensitiveJobs() {
    return this.jobs
      .find({
        type: "expenses_total",
        status: "pending",
        scheduleType: {
          $in: [
            "end_of_day" satisfies ExpenseReminderScheduleType,
            "end_of_month" satisfies ExpenseReminderScheduleType,
          ],
        },
      })
      .toArray();
  }
}

export const expenseReminderRepository = new ExpenseReminderRepository();
