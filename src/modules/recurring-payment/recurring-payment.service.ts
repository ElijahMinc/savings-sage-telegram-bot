import { MongoServerError, ObjectId } from "mongodb";
import { endOfMonth } from "date-fns";
import { fromZonedTime, toZonedTime } from "date-fns-tz";
import { collections } from "@/db/collections";
import {
  IRecurringChargeDetails,
  IRecurringChargeDocument,
  IRecurringPaymentDefinition,
  IRecurringPaymentDocument,
  RecurringPaymentStatus,
} from "@/db/schema/recurring-payment.schema";
import { decryptValue, encryptValue } from "@/security/data-crypto";
import { transactionService } from "@/modules/transaction";
import { paymentIngestService } from "@/modules/payment-ingest/payment-ingest.service";
import {
  applyEditedAmount,
  currencyService,
  fxRateService,
  getBaseCurrency,
  getPaidMoney,
} from "@/modules/currency";
import { convertMinorUnits } from "@/modules/currency/fx-rate.service";
import { sessionsService } from "@/services/SessionService";
import { resolveReminderTimezone } from "@/helpers/reminderSchedule.helper";
import { IAmountData, SessionData } from "@/types/app-context.interface";
import { chargesPerMonth, getChargesBetween, getNextCharge } from "./recurring-schedule";
import { IPaidMoney, isSamePayment } from "./recurring-match";

export const MAX_RECURRING_PAYMENTS = 50;
/** A worker that crashed mid-way frees the payment after this. */
const LOCK_MS = 5 * 60 * 1000;
/** Retry a failed recording (e.g. no exchange rate) this often... */
const RETRY_MS = 30 * 60 * 1000;
/** ...and give up on that due day after this, telling the user. */
const GIVE_UP_AFTER_MS = 24 * 60 * 60 * 1000;

export interface IRecurringPayment extends IRecurringPaymentDefinition {
  id: string;
  key: string;
  chatId: number;
  status: RecurringPaymentStatus;
  nextRunAt: Date;
  nextDueDate: string;
}

export interface IRecurringCharge extends IRecurringChargeDetails {
  id: string;
  key: string;
  recurringId: string;
  dueDate: string;
  transactionId: number;
  status: IRecurringChargeDocument["status"];
}

const decodePayment = (doc: IRecurringPaymentDocument): IRecurringPayment => ({
  ...decryptValue<IRecurringPaymentDefinition>(doc.definition),
  id: doc._id!.toHexString(),
  key: doc.key,
  chatId: doc.chatId,
  status: doc.status,
  nextRunAt: doc.nextRunAt,
  nextDueDate: doc.nextDueDate,
});

const decodeCharge = (doc: IRecurringChargeDocument): IRecurringCharge => ({
  ...decryptValue<IRecurringChargeDetails>(doc.details),
  id: doc._id!.toHexString(),
  key: doc.key,
  recurringId: doc.recurringId.toHexString(),
  dueDate: doc.dueDate,
  transactionId: doc.transactionId,
  status: doc.status,
});

const toObjectId = (id: string) =>
  ObjectId.isValid(id) && /^[0-9a-f]{24}$/i.test(id) ? new ObjectId(id) : null;

const isDuplicateKeyError = (error: unknown) =>
  error instanceof MongoServerError && error.code === 11000;

const toDefinition = (
  payment: IRecurringPaymentDefinition,
): IRecurringPaymentDefinition => ({
  title: payment.title,
  amount: payment.amount,
  currency: payment.currency,
  category: payment.category,
  schedule: payment.schedule,
});

/** Start and end of the local day `dueDate` ("yyyy-MM-dd") in `timezone`. */
const localDayRange = (dueDate: string, timezone: string) => {
  const [year, month, day] = dueDate.split("-").map(Number);
  return {
    start: fromZonedTime(new Date(year, month - 1, day, 0, 0, 0, 0), timezone),
    end: fromZonedTime(
      new Date(year, month - 1, day, 23, 59, 59, 999),
      timezone,
    ),
  };
};

const getTimezone = (session: SessionData | null | undefined) =>
  resolveReminderTimezone(session?.timezone);

export type ChargeOutcome =
  | {
      status: "recorded";
      payment: IRecurringPayment;
      charge: IRecurringCharge;
      transaction: IAmountData;
      /** A phone payment recorded the same day that looks like this one. */
      walletDuplicate: { transactionId: number; merchant?: string } | null;
    }
  /** That due day was already recorded (e.g. a worker restarted). */
  | { status: "already_recorded" }
  | { status: "retry_later"; error: string }
  | { status: "gave_up"; payment: IRecurringPayment; error: string };

export class RecurringPaymentService {
  private readonly payments = collections.recurringPayments;
  private readonly charges = collections.recurringCharges;

  async list(key: string) {
    const docs = await this.payments
      .find({ key })
      .sort({ createdAt: 1 })
      .toArray();
    return docs.map(decodePayment);
  }

  async get(key: string, id: string) {
    const _id = toObjectId(id);
    const doc = _id ? await this.payments.findOne({ _id, key }) : null;
    return doc ? decodePayment(doc) : null;
  }

  async count(key: string) {
    return this.payments.countDocuments({ key });
  }

  async create(
    key: string,
    chatId: number,
    definition: IRecurringPaymentDefinition,
    session: SessionData | null | undefined,
    now = new Date(),
  ) {
    const next = getNextCharge(definition.schedule, now, getTimezone(session));
    const doc: IRecurringPaymentDocument = {
      key,
      chatId,
      definition: encryptValue(toDefinition(definition)),
      status: "active",
      nextRunAt: next.runAt,
      nextDueDate: next.dueDate,
      createdAt: now,
      updatedAt: now,
    };
    const { insertedId } = await this.payments.insertOne(doc);
    return decodePayment({ ...doc, _id: insertedId });
  }

  async update(
    key: string,
    id: string,
    patch: Partial<IRecurringPaymentDefinition>,
    session: SessionData | null | undefined,
    now = new Date(),
  ) {
    const current = await this.get(key, id);

    if (!current) {
      return null;
    }

    const definition = toDefinition({ ...current, ...patch });
    const $set: Partial<IRecurringPaymentDocument> = {
      definition: encryptValue(definition),
      updatedAt: now,
    };

    if (patch.schedule) {
      const next = getNextCharge(patch.schedule, now, getTimezone(session));
      $set.nextRunAt = next.runAt;
      $set.nextDueDate = next.dueDate;
    }

    await this.payments.updateOne({ _id: new ObjectId(id), key }, { $set });
    return this.get(key, id);
  }

  async setPaused(
    key: string,
    id: string,
    paused: boolean,
    session: SessionData | null | undefined,
    now = new Date(),
  ) {
    const current = await this.get(key, id);

    if (!current) {
      return null;
    }

    const $set: Partial<IRecurringPaymentDocument> = {
      status: paused ? "paused" : "active",
      updatedAt: now,
    };

    if (!paused) {
      // Days missed while paused are not recorded.
      const next = getNextCharge(current.schedule, now, getTimezone(session));
      $set.nextRunAt = next.runAt;
      $set.nextDueDate = next.dueDate;
    }

    await this.payments.updateOne(
      { _id: new ObjectId(id), key },
      { $set, $unset: { failures: "", lastError: "" } },
    );
    return this.get(key, id);
  }

  async delete(key: string, id: string) {
    const _id = toObjectId(id);

    if (!_id) {
      return false;
    }

    const { deletedCount } = await this.payments.deleteOne({ _id, key });
    return deletedCount > 0;
  }

  private async toBase(
    money: IPaidMoney,
    baseCurrency: string,
    now: Date,
  ): Promise<number | null> {
    if (money.currency === baseCurrency) {
      return money.amount;
    }

    try {
      const rate = await fxRateService.getRate(
        money.currency,
        baseCurrency,
        now,
      );
      return convertMinorUnits(money.amount, rate);
    } catch {
      return null;
    }
  }

  /**
   * Fixed costs per average month, in the main currency. Payments whose
   * currency can't be converted right now are returned in `unconverted`.
   */
  async getMonthlyTotal(
    payments: IRecurringPayment[],
    session: SessionData | null | undefined,
    now = new Date(),
  ) {
    const baseCurrency = getBaseCurrency(session);
    let total = 0;
    const unconverted = new Map<string, number>();

    for (const payment of payments) {
      if (payment.status !== "active") {
        continue;
      }

      const perMonth = Math.round(
        payment.amount * chargesPerMonth(payment.schedule),
      );
      const converted = await this.toBase(
        { amount: perMonth, currency: payment.currency },
        baseCurrency,
        now,
      );

      if (converted == null) {
        unconverted.set(
          payment.currency,
          (unconverted.get(payment.currency) ?? 0) + perMonth,
        );
      } else {
        total += converted;
      }
    }

    return {
      total,
      currency: baseCurrency,
      unconverted: [...unconverted.entries()].map(([currency, amount]) => ({
        amount,
        currency,
      })),
    };
  }

  /**
   * What active recurring payments will still take this month (after `now`),
   * in the main currency. Used to keep the daily limit honest.
   */
  async getUpcomingThisMonth(
    key: string,
    session: SessionData | null | undefined,
    now = new Date(),
  ) {
    const docs = await this.payments.find({ key, status: "active" }).toArray();

    if (!docs.length) {
      return 0;
    }

    const timezone = getTimezone(session);
    const baseCurrency = getBaseCurrency(session);
    const monthEnd = fromZonedTime(
      endOfMonth(toZonedTime(now, timezone)),
      timezone,
    );
    let total = 0;

    for (const payment of docs.map(decodePayment)) {
      const count = getChargesBetween(
        payment.schedule,
        // Also counts a due day that is late (e.g. waiting for a rate).
        new Date(Math.min(now.getTime(), payment.nextRunAt.getTime() - 1)),
        monthEnd,
        timezone,
      ).length;

      if (!count) {
        continue;
      }

      total +=
        (await this.toBase(
          { amount: payment.amount * count, currency: payment.currency },
          baseCurrency,
          now,
        )) ?? 0;
    }

    return total;
  }

  /** Ids of the expenses that recurring payments recorded since `since`. */
  async getRecordedTransactionIds(key: string, since: Date) {
    const docs = await this.charges
      .find({ key, status: "recorded", createdAt: { $gte: since } })
      .project<{ transactionId: number }>({ transactionId: 1 })
      .toArray();

    return new Set(docs.map((doc) => doc.transactionId));
  }

  /** Takes the next due payment for this worker, or null. */
  async claimNextDue(now = new Date()) {
    const doc = await this.payments.findOneAndUpdate(
      {
        status: "active",
        nextRunAt: { $lte: now },
        $or: [
          { lockedUntil: { $exists: false } },
          { lockedUntil: { $lte: now } },
        ],
      },
      { $set: { lockedUntil: new Date(now.getTime() + LOCK_MS) } },
      { sort: { nextRunAt: 1 }, returnDocument: "after" },
    );

    return doc ?? null;
  }

  private async advance(doc: IRecurringPaymentDocument, timezone: string) {
    const payment = decodePayment(doc);
    const next = getNextCharge(payment.schedule, doc.nextRunAt, timezone);

    await this.payments.updateOne(
      { _id: doc._id },
      {
        $set: {
          nextRunAt: next.runAt,
          nextDueDate: next.dueDate,
          updatedAt: new Date(),
        },
        $unset: { lockedUntil: "", failures: "", lastError: "" },
      },
    );
  }

  /** Records the expense for the claimed payment's due day. */
  async charge(
    doc: IRecurringPaymentDocument,
    now = new Date(),
  ): Promise<ChargeOutcome> {
    const payment = decodePayment(doc);
    const session = (await sessionsService.getSessionDataByKey(doc.key)) ?? {};
    const timezone = getTimezone(session);
    const dueAt = doc.nextRunAt;

    let money: Awaited<ReturnType<typeof currencyService.toRecordMoney>>;

    try {
      money = await currencyService.toRecordMoney(
        session,
        payment.amount,
        payment.currency,
        dueAt,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);

      if (now.getTime() - dueAt.getTime() >= GIVE_UP_AFTER_MS) {
        await this.advance(doc, timezone);
        return { status: "gave_up", payment, error: message };
      }

      await this.payments.updateOne(
        { _id: doc._id },
        {
          $set: {
            lockedUntil: new Date(now.getTime() + RETRY_MS),
            lastError: message,
          },
          $inc: { failures: 1 },
        },
      );
      return { status: "retry_later", error: message };
    }

    const transaction: IAmountData = {
      id: Date.now(),
      ...money,
      category: payment.category,
      created_date: dueAt,
    };
    const details: IRecurringChargeDetails = {
      title: payment.title,
      amount: payment.amount,
      currency: payment.currency,
      category: payment.category,
    };
    const chargeDoc: IRecurringChargeDocument = {
      key: doc.key,
      recurringId: doc._id!,
      dueDate: doc.nextDueDate,
      transactionId: transaction.id,
      details: encryptValue(details),
      status: "recorded",
      createdAt: now,
    };

    try {
      const { insertedId } = await this.charges.insertOne(chargeDoc);
      chargeDoc._id = insertedId;
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        await this.advance(doc, timezone);
        return { status: "already_recorded" };
      }
      throw error;
    }

    try {
      await transactionService.addExpense(doc.key, transaction);
    } catch (error) {
      await this.charges
        .deleteOne({ _id: chargeDoc._id })
        .catch(() => undefined);
      throw error;
    }

    await this.advance(doc, timezone);

    const walletDuplicate = await this.findWalletDuplicate(
      doc.key,
      details,
      doc.nextDueDate,
      timezone,
    ).catch((error) => {
      console.error("Recurring duplicate check failed:", error);
      return null;
    });

    return {
      status: "recorded",
      payment,
      charge: decodeCharge(chargeDoc),
      transaction,
      walletDuplicate,
    };
  }

  /** Releases a claimed payment after an unexpected error. */
  async releaseAfterError(doc: IRecurringPaymentDocument, error: unknown) {
    await this.payments.updateOne(
      { _id: doc._id },
      {
        $set: {
          lockedUntil: new Date(Date.now() + RETRY_MS),
          lastError: error instanceof Error ? error.message : String(error),
        },
        $inc: { failures: 1 },
      },
    );
  }

  /** A phone payment from the same local day with the same money and name. */
  private async findWalletDuplicate(
    key: string,
    details: IRecurringChargeDetails,
    dueDate: string,
    timezone: string,
  ) {
    const { start, end } = localDayRange(dueDate, timezone);
    const events = await collections.ingestEvents
      .find({
        key,
        transactionType: "expense",
        createdAt: { $gte: start, $lte: end },
      })
      .toArray();

    for (const event of events) {
      const transaction = await transactionService.getExpenseById(
        key,
        event.transactionId,
      );

      if (!transaction) {
        continue;
      }

      const merchant =
        event.merchant == null ? undefined : decryptValue<string>(event.merchant);

      if (
        isSamePayment(details, { ...getPaidMoney(transaction), merchant })
      ) {
        return { transactionId: transaction.id, merchant };
      }
    }

    return null;
  }

  /**
   * For a payment that just came from the phone: a recurring payment already
   * recorded today that looks like the same thing.
   */
  async findChargeForPhonePayment(
    key: string,
    payment: IPaidMoney & { merchant?: string },
    now = new Date(),
  ) {
    const session = await sessionsService.getSessionDataByKey(key);
    const localToday = toLocalDate(now, getTimezone(session));
    const docs = await this.charges
      .find({ key, dueDate: localToday, status: "recorded" })
      .toArray();

    for (const charge of docs.map(decodeCharge)) {
      if (isSamePayment(charge, payment)) {
        return charge;
      }
    }

    return null;
  }

  async getCharge(key: string, chargeId: string) {
    const _id = toObjectId(chargeId);
    const doc = _id ? await this.charges.findOne({ _id, key }) : null;
    return doc ? decodeCharge(doc) : null;
  }

  /** "Skip this time": removes the recorded expense. */
  async skipCharge(key: string, chargeId: string) {
    const charge = await this.getCharge(key, chargeId);

    if (!charge || charge.status !== "recorded") {
      return null;
    }

    await transactionService.deleteExpenseById(key, charge.transactionId);
    await this.charges.updateOne(
      { _id: new ObjectId(chargeId), key },
      { $set: { status: "skipped" } },
    );
    return charge;
  }

  /** New amount for this time only, in the currency the payment is in. */
  async changeChargeAmount(key: string, chargeId: string, amount: number) {
    const charge = await this.getCharge(key, chargeId);

    if (!charge || charge.status !== "recorded") {
      return null;
    }

    const transaction = await transactionService.getExpenseById(
      key,
      charge.transactionId,
    );

    if (!transaction) {
      return null;
    }

    // The amount is typed in the currency it was paid in, like any edit.
    const update = applyEditedAmount(transaction, amount);

    await transactionService.updateExpenseById(
      key,
      charge.transactionId,
      update,
    );
    await this.charges.updateOne(
      { _id: new ObjectId(chargeId), key },
      { $set: { details: encryptValue({ ...toChargeDetails(charge), amount }) } },
    );

    return {
      charge: { ...charge, amount },
      transaction: { ...transaction, ...update },
    };
  }

  /** "Use this amount from now on" after changing one charge. */
  async applyChargeAmountToPayment(
    key: string,
    chargeId: string,
    session: SessionData | null | undefined,
  ) {
    const charge = await this.getCharge(key, chargeId);

    if (!charge) {
      return null;
    }

    return this.update(
      key,
      charge.recurringId,
      { amount: charge.amount },
      session,
    );
  }

  /** Removes a duplicate phone payment (keeps the recurring one). */
  async deletePhoneDuplicate(key: string, transactionId: number) {
    return paymentIngestService.deleteImported(key, transactionId);
  }
}

const toChargeDetails = (
  charge: IRecurringCharge,
): IRecurringChargeDetails => ({
  title: charge.title,
  amount: charge.amount,
  currency: charge.currency,
  category: charge.category,
});

const toLocalDate = (date: Date, timezone: string) => {
  const local = toZonedTime(date, timezone);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${local.getFullYear()}-${pad(local.getMonth() + 1)}-${pad(local.getDate())}`;
};

export const recurringPaymentService = new RecurringPaymentService();
