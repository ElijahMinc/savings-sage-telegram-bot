import { createHash, randomBytes } from "crypto";
import { MongoServerError } from "mongodb";
import { collections } from "@/db/collections";
import { IIngestEventDocument } from "@/db/schema/payment-ingest.schema";
import { decryptValue, encryptValue, lookupHash } from "@/security/data-crypto";
import { DEFAULT_EXPENSE_CATEGORIES } from "@/constants";
import { transactionService } from "@/modules/transaction";
import { currencyService } from "@/modules/currency/currency.service";
import { getInputCurrency } from "@/modules/currency/money";
import { FxRateUnavailableError } from "@/modules/currency/fx-rate.service";
import { sessionsService } from "@/services/SessionService";
import { checkBudgetSafely } from "@/modules/category-budget";
import {
  getTopCategoriesByUsage,
  mergeCategories,
  sanitizeCategory,
} from "@/helpers/categoryOptions.helper";
import { IAmountData, TransactionType } from "@/types/app-context.interface";
import {
  IngestPayloadError,
  INormalizedPayment,
  normalizeIngestPayload,
  normalizeMerchant,
} from "./payment.parser";

const MAX_CATEGORY_BUTTONS = 6;
const DEFAULT_CATEGORY = "Other";
/** Same amount at the same merchant within this window is one payment. */
const DUPLICATE_WINDOW_MS = 2 * 60 * 1000;

export const hashIngestToken = (token: string) =>
  createHash("sha256").update(token).digest("hex");

/** Stored hashed: the raw form holds the amount and the merchant. */
export const ingestFingerprint = (payment: INormalizedPayment, now: Date) =>
  lookupHash(rawIngestFingerprint(payment, now));

export const rawIngestFingerprint = (payment: INormalizedPayment, now: Date) =>
  payment.clientId
    ? `id:${payment.clientId}`
    : [
        payment.type,
        payment.amount,
        payment.currency ?? "",
        payment.merchant ? normalizeMerchant(payment.merchant) : "",
        Math.floor(now.getTime() / DUPLICATE_WINDOW_MS),
      ].join(":");

export const merchantLookupHash = (merchant: string) =>
  lookupHash(`merchant:${normalizeMerchant(merchant)}`);

export interface IIngestEvent extends Omit<IIngestEventDocument, "categories"> {
  categories: string[];
}

const decodeEvent = (event: IIngestEventDocument): IIngestEvent => ({
  ...event,
  merchant:
    event.merchant == null ? undefined : decryptValue<string>(event.merchant),
  categories: decryptValue<string[]>(event.categories) ?? [],
});

const isDuplicateKeyError = (error: unknown) =>
  error instanceof MongoServerError && error.code === 11000;

export type IngestResult =
  | { status: "unauthorized" }
  | { status: "rejected"; chatId: number; reason: IngestPayloadError }
  | { status: "duplicate" }
  | {
      status: "fx_unavailable";
      chatId: number;
      amount: number;
      currency: string;
      merchant?: string;
    }
  | {
      status: "recorded";
      chatId: number;
      key: string;
      transaction: IAmountData;
      type: TransactionType;
      merchant?: string;
      rememberedCategory: boolean;
      categories: string[];
      /** Set when this payment crossed 70% or 100% of a category budget. */
      budgetAlert: string | null;
    };

export class PaymentIngestService {
  /** Creates (or replaces) the user's phone link token. Shown to them once. */
  async issueToken(key: string, chatId: number) {
    const token = randomBytes(24).toString("base64url");

    await collections.ingestTokens.updateOne(
      { key },
      {
        $set: {
          tokenHash: hashIngestToken(token),
          chatId,
          createdAt: new Date(),
        },
        $unset: { lastUsedAt: "" },
      },
      { upsert: true },
    );

    return token;
  }

  async revokeToken(key: string) {
    const { deletedCount } = await collections.ingestTokens.deleteOne({ key });
    return deletedCount > 0;
  }

  async getConnection(key: string) {
    return collections.ingestTokens.findOne({ key });
  }

  private async getCategoryOptions(key: string, type: TransactionType) {
    const items =
      type === "income"
        ? await transactionService.getIncomeByKey(key)
        : await transactionService.getExpensesByKey(key);

    return mergeCategories(
      getTopCategoriesByUsage(items, MAX_CATEGORY_BUTTONS),
      DEFAULT_EXPENSE_CATEGORIES,
    ).slice(0, MAX_CATEGORY_BUTTONS + 3);
  }

  async ingest(
    token: string,
    payload: Record<string, unknown>,
  ): Promise<IngestResult> {
    const connection = await collections.ingestTokens.findOne({
      tokenHash: hashIngestToken(token),
    });

    if (!connection) {
      return { status: "unauthorized" };
    }

    const { key, chatId } = connection;
    const now = new Date();
    await collections.ingestTokens.updateOne(
      { _id: connection._id },
      { $set: { lastUsedAt: now } },
    );

    const payment = normalizeIngestPayload(payload);

    if ("error" in payment) {
      return { status: "rejected", chatId, reason: payment };
    }

    const session = (await sessionsService.getSessionDataByKey(key)) ?? {};
    const remembered = payment.merchant
      ? await this.findMerchantCategory(key, payment.merchant)
      : null;
    const category = sanitizeCategory(remembered) ?? DEFAULT_CATEGORY;
    const categories = await this.getCategoryOptions(key, payment.type);
    const paidCurrency = payment.currency ?? getInputCurrency(session);
    let money: Awaited<ReturnType<typeof currencyService.toRecordMoney>>;

    try {
      money = await currencyService.toRecordMoney(
        session,
        payment.amount,
        paidCurrency,
        now,
      );
    } catch (error) {
      if (error instanceof FxRateUnavailableError) {
        return {
          status: "fx_unavailable",
          chatId,
          amount: payment.amount,
          currency: paidCurrency,
          merchant: payment.merchant,
        };
      }
      throw error;
    }

    const transaction: IAmountData = {
      id: now.getTime(),
      ...money,
      category,
      created_date: now,
    };

    try {
      await collections.ingestEvents.insertOne({
        key,
        fingerprint: ingestFingerprint(payment, now),
        transactionId: transaction.id,
        transactionType: payment.type,
        ...(payment.merchant
          ? { merchant: encryptValue(payment.merchant) }
          : {}),
        categories: encryptValue(categories),
        createdAt: now,
      });
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        return { status: "duplicate" };
      }
      throw error;
    }

    try {
      if (payment.type === "income") {
        await transactionService.addIncome(key, transaction);
      } else {
        await transactionService.addExpense(key, transaction);
      }
    } catch (error) {
      // Let the phone retry instead of treating the retry as a duplicate.
      await collections.ingestEvents
        .deleteOne({ key, transactionId: transaction.id })
        .catch(() => undefined);
      throw error;
    }

    const budgetAlert =
      payment.type === "expense"
        ? await checkBudgetSafely({ key, session, category, now })
        : null;

    return {
      status: "recorded",
      chatId,
      key,
      transaction,
      type: payment.type,
      merchant: payment.merchant,
      rememberedCategory: Boolean(remembered),
      categories,
      budgetAlert,
    };
  }

  async getEvent(key: string, transactionId: number) {
    const event = await collections.ingestEvents.findOne({
      key,
      transactionId,
    });
    return event ? decodeEvent(event) : null;
  }

  private async findMerchantCategory(key: string, merchant: string) {
    const doc =
      (await collections.merchantCategories.findOne({
        key,
        merchantHash: merchantLookupHash(merchant),
      })) ??
      // Saved before encryption and not migrated yet.
      (await collections.merchantCategories.findOne({
        key,
        merchant: normalizeMerchant(merchant),
        merchantHash: { $exists: false },
      }));

    return doc ? decryptValue<string>(doc.category) : null;
  }

  private async rememberMerchantCategory(
    key: string,
    merchant: string,
    category: string,
  ) {
    await collections.merchantCategories.updateOne(
      { key, merchantHash: merchantLookupHash(merchant) },
      {
        $set: {
          merchant: encryptValue(merchant),
          category: encryptValue(category),
          updatedAt: new Date(),
        },
      },
      { upsert: true },
    );
    await collections.merchantCategories.deleteOne({
      key,
      merchant: normalizeMerchant(merchant),
      merchantHash: { $exists: false },
    });
  }

  /** Sets the category and remembers it for this merchant. */
  async setCategory(key: string, transactionId: number, categoryIndex: number) {
    const event = await this.getEvent(key, transactionId);
    const category = event?.categories[categoryIndex];

    if (!event || !category) {
      return null;
    }

    const update = { category };
    const updated =
      event.transactionType === "income"
        ? await transactionService.updateIncomeById(key, transactionId, update)
        : await transactionService.updateExpenseById(
            key,
            transactionId,
            update,
          );

    if (!updated) {
      return null;
    }

    if (event.merchant) {
      await this.rememberMerchantCategory(key, event.merchant, category);
    }

    let budgetAlert: string | null = null;

    if (event.transactionType === "expense") {
      const session = (await sessionsService.getSessionDataByKey(key)) ?? {};
      budgetAlert = await checkBudgetSafely({ key, session, category });
    }

    return {
      category,
      merchant: event.merchant,
      type: event.transactionType,
      budgetAlert,
    };
  }

  /** Returns the deleted payment's type, or null when nothing was deleted. */
  async deleteImported(
    key: string,
    transactionId: number,
  ): Promise<TransactionType | null> {
    const event = await this.getEvent(key, transactionId);

    if (!event) {
      return null;
    }

    const deleted =
      event.transactionType === "income"
        ? await transactionService.deleteIncomeById(key, transactionId)
        : await transactionService.deleteExpenseById(key, transactionId);

    return deleted ? event.transactionType : null;
  }
}

export const paymentIngestService = new PaymentIngestService();
