import { collections } from "@/db/collections";
import { ITransactionRecordStored } from "@/db/schema/transaction.schema";
import { IAmountData, TransactionType } from "@/types/app-context.interface";
import { decryptValue } from "@/security/data-crypto";
import {
  decodeTransaction,
  encodeField,
  encodeTransaction,
} from "./transaction.codec";
import { MongoServerError } from "mongodb";

export type TransactionUpdate = Partial<
  Pick<IAmountData, "amount" | "category" | "currency" | "original">
>;

/** `original: undefined` removes the field instead of storing null. */
const toUpdateOperators = (update: TransactionUpdate) => {
  const $set: Record<string, unknown> = {};
  const $unset: Record<string, ""> = {};

  for (const [field, value] of Object.entries(update)) {
    if (value === undefined) {
      if (field === "original") {
        $unset[field] = "";
      }
      continue;
    }

    $set[field] = encodeField(field, value);
  }

  return {
    ...(Object.keys($set).length ? { $set } : {}),
    ...(Object.keys($unset).length ? { $unset } : {}),
  };
};

export interface IRangeRecord {
  id: number;
  /** Minor units in the user's main currency. */
  amount: number;
  category: string;
  created_date: Date;
}

export class TransactionRepository {
  private readonly transactions = collections.transactions;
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
          let existingIndexes: Awaited<
            ReturnType<typeof this.transactions.indexes>
          > = [];

          try {
            existingIndexes = await this.transactions.indexes();
          } catch (error) {
            if (!this.isNamespaceNotFoundError(error)) {
              throw error;
            }
          }

          const legacyUniqueIndex = existingIndexes.find((index) => {
            const keyNames = Object.keys(index.key ?? {});
            return (
              index.unique === true &&
              keyNames.length === 3 &&
              index.key?.key === 1 &&
              index.key?.type === 1 &&
              index.key?.id === 1
            );
          });

          if (legacyUniqueIndex?.name) {
            try {
              await this.transactions.dropIndex(legacyUniqueIndex.name);
            } catch (error) {
              if (!this.isNamespaceNotFoundError(error)) {
                throw error;
              }
            }
          }

          return Promise.all([
            this.transactions.createIndex({ key: 1, type: 1 }),
            this.transactions.createIndex(
              { key: 1, type: 1, id: 1 },
              { unique: true },
            ),
            this.transactions.createIndex({ key: 1, created_date: -1, id: -1 }),
          ]);
        } catch (error) {
          this.indexInitPromise = null;
          throw error;
        }
      })();
    }

    await this.indexInitPromise;
  }

  async getTransactionsByType(key: string, type: TransactionType) {
    const items = await this.transactions
      .find({ key, type })
      .sort({ created_date: 1 })
      .toArray();
    return items.map(decodeTransaction);
  }

  async addTransaction(
    key: string,
    type: TransactionType,
    transaction: IAmountData,
  ) {
    await this.transactions.insertOne({
      ...encodeTransaction(transaction),
      key,
      type,
    });
  }

  async getTransactionById(key: string, type: TransactionType, id: number) {
    const item = await this.transactions.findOne({ key, type, id });
    return item ? decodeTransaction(item) : null;
  }

  async deleteTransactionById(key: string, type: TransactionType, id: number) {
    const { deletedCount } = await this.transactions.deleteOne({
      key,
      type,
      id,
    });
    return deletedCount > 0;
  }

  async updateTransactionById(
    key: string,
    type: TransactionType,
    id: number,
    update: TransactionUpdate,
  ) {
    const { matchedCount } = await this.transactions.updateOne(
      { key, type, id },
      toUpdateOperators(update),
    );

    return matchedCount > 0;
  }

  /** When the user's first record was made, or null without records. */
  async getFirstRecordDate(key: string): Promise<Date | null> {
    const first = await this.transactions.findOne(
      { key },
      { sort: { created_date: 1 }, projection: { created_date: 1 } },
    );

    return first ? new Date(first.created_date) : null;
  }

  async countByKey(key: string) {
    return this.transactions.countDocuments({ key }, { limit: 1 });
  }

  async getAllByKey(key: string) {
    const items = await this.transactions.find({ key }).toArray();
    return items.map(decodeTransaction);
  }

  /** Rewrites amount fields of many records at once (e.g. a currency change). */
  async bulkUpdateMoney(
    key: string,
    updates: {
      type: TransactionType;
      id: number;
      update: Pick<IAmountData, "amount" | "currency" | "original">;
    }[],
  ) {
    if (!updates.length) {
      return;
    }

    await this.transactions.bulkWrite(
      updates.map(({ type, id, update }) => ({
        updateOne: {
          filter: { key, type, id },
          update: toUpdateOperators(update),
        },
      })),
      { ordered: false },
    );
  }

  async clearTransactionsByType(key: string, type: TransactionType) {
    await this.transactions.deleteMany({ key, type });
  }

  /**
   * Amounts are encrypted, so MongoDB cannot add them up: the records of the
   * range are read and summed here. A month is at most a few hundred records.
   */
  private async getRangeRecords(
    key: string,
    type: TransactionType,
    start: Date,
    end: Date,
  ) {
    const items = await this.transactions
      .find({ key, type, created_date: { $gte: start, $lte: end } })
      .project<ITransactionRecordStored>({
        id: 1,
        amount: 1,
        category: 1,
        created_date: 1,
      })
      .toArray();

    return items.map((item) => ({
      id: item.id,
      created_date: item.created_date,
      amount: Number(decryptValue<number>(item.amount)),
      category:
        item.category == null ? undefined : decryptValue<string>(item.category),
    }));
  }

  /** Amount, category and date of each record in the range. */
  async listInRange(
    key: string,
    type: TransactionType,
    start: Date,
    end: Date,
  ): Promise<IRangeRecord[]> {
    const items = await this.getRangeRecords(key, type, start, end);

    return items.map((item) => ({
      id: item.id,
      amount: item.amount,
      category:
        typeof item.category === "string" && item.category.trim()
          ? item.category
          : "Other",
      created_date: new Date(item.created_date),
    }));
  }

  async sumInRange(
    key: string,
    type: TransactionType,
    start: Date,
    end: Date,
  ): Promise<number> {
    const items = await this.getRangeRecords(key, type, start, end);
    return items.reduce((total, item) => total + item.amount, 0);
  }

  async sumByCategoryInRange(
    key: string,
    type: TransactionType,
    start: Date,
    end: Date,
  ): Promise<{ category: string; total: number }[]> {
    const items = await this.getRangeRecords(key, type, start, end);
    const totals = new Map<string, number>();

    for (const item of items) {
      const category =
        typeof item.category === "string" && item.category.trim()
          ? item.category
          : "Other";
      totals.set(category, (totals.get(category) ?? 0) + item.amount);
    }

    return [...totals.entries()]
      .map(([category, total]) => ({ category, total }))
      .sort((a, b) => b.total - a.total);
  }

  async countInRange(
    key: string,
    type: TransactionType,
    start: Date,
    end: Date,
  ): Promise<number> {
    return this.transactions.countDocuments({
      key,
      type,
      created_date: { $gte: start, $lte: end },
    });
  }

  async getTransactionsPageByKey(key: string, page: number, pageSize: number) {
    const skip = Math.max(0, page) * pageSize;

    const [total, items] = await Promise.all([
      this.transactions.countDocuments({ key }),
      this.transactions
        .find<ITransactionRecordStored>({ key })
        .sort({ created_date: -1, id: -1 })
        .skip(skip)
        .limit(pageSize)
        .toArray(),
    ]);

    return { total, items: items.map(decodeTransaction) };
  }

  /** Everything stored for these keys, decrypted (for /export). */
  async getAllByKeys(keys: string[]) {
    const items = await this.transactions
      .find({ key: { $in: keys } })
      .sort({ created_date: 1, id: 1 })
      .toArray();
    return items.map(decodeTransaction);
  }
}

export const transactionRepository = new TransactionRepository();
