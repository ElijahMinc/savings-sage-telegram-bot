import { ObjectId } from "mongodb";

export type RecurringFrequency = "monthly" | "weekly" | "yearly";

export interface IRecurringSchedule {
  frequency: RecurringFrequency;
  /**
   * monthly and yearly: day of the month, 1-31 (a longer day than the month
   * has falls on its last day); weekly: ISO weekday, 1 = Monday ... 7 = Sunday.
   */
  day: number;
  /** yearly only: 1-12. */
  month?: number;
}

/** What the user set up. Stored encrypted as a whole. */
export interface IRecurringPaymentDefinition {
  title: string;
  /** Minor units in `currency` (the currency it is paid in). */
  amount: number;
  currency: string;
  category: string;
  schedule: IRecurringSchedule;
}

export type RecurringPaymentStatus = "active" | "paused";

/**
 * A recurring payment (rent, subscription). Everything about it is in the
 * encrypted `definition`; only what the worker needs to find due payments
 * is stored in the clear.
 */
export interface IRecurringPaymentDocument {
  _id?: ObjectId;
  key: string;
  chatId: number;
  definition: string;
  status: RecurringPaymentStatus;
  /** Next time the expense is recorded (09:00 local time of the due day). */
  nextRunAt: Date;
  /** "yyyy-MM-dd" of the next due day in the user's timezone. */
  nextDueDate: string;
  /** Set while a worker records it, or until a failed attempt is retried. */
  lockedUntil?: Date;
  failures?: number;
  lastError?: string;
  createdAt: Date;
  updatedAt: Date;
}

/** What was recorded for one due day. Stored encrypted. */
export interface IRecurringChargeDetails {
  title: string;
  /** Minor units in `currency`, what was paid this time. */
  amount: number;
  currency: string;
  category: string;
}

export type RecurringChargeStatus = "recorded" | "skipped";

/**
 * One recording of a recurring payment. The unique (recurringId, dueDate)
 * index makes sure a due day is never recorded twice.
 */
export interface IRecurringChargeDocument {
  _id?: ObjectId;
  key: string;
  recurringId: ObjectId;
  dueDate: string;
  transactionId: number;
  details: string;
  status: RecurringChargeStatus;
  createdAt: Date;
}
