import {
  addDays,
  format,
  getDaysInMonth,
  getISODay,
  set,
  startOfDay,
} from "date-fns";
import { fromZonedTime, toZonedTime } from "date-fns-tz";
import { IRecurringSchedule } from "@/db/schema/recurring-payment.schema";

/** Local hour a recurring payment is recorded on its due day. */
export const RECURRING_CHARGE_HOUR = 9;

/** A year and a bit: every schedule has a due day within it. */
const MAX_LOOKAHEAD_DAYS = 400;

export const WEEKDAY_NAMES = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];

export const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export const isValidSchedule = (schedule: IRecurringSchedule) => {
  const { frequency, day, month } = schedule;

  if (!Number.isInteger(day)) {
    return false;
  }

  switch (frequency) {
    case "weekly":
      return day >= 1 && day <= 7;
    case "monthly":
      return day >= 1 && day <= 31;
    case "yearly":
      return (
        day >= 1 &&
        month != null &&
        Number.isInteger(month) &&
        month >= 1 &&
        month <= 12 &&
        // 29.02 is allowed (falls on 28.02 in other years), 31.04 is not.
        day <= getDaysInMonth(new Date(2024, month - 1, 1))
      );
    default:
      return false;
  }
};

/** Day `day` of the given month, or its last day when the month is shorter. */
const clampDayOfMonth = (localDate: Date, day: number) =>
  Math.min(day, getDaysInMonth(localDate));

/** `localDate` holds a calendar date (its local fields are what count). */
export const isDueOn = (schedule: IRecurringSchedule, localDate: Date) => {
  switch (schedule.frequency) {
    case "weekly":
      return getISODay(localDate) === schedule.day;
    case "monthly":
      return (
        localDate.getDate() === clampDayOfMonth(localDate, schedule.day)
      );
    case "yearly":
      return (
        localDate.getMonth() + 1 === schedule.month &&
        localDate.getDate() === clampDayOfMonth(localDate, schedule.day)
      );
    default:
      return false;
  }
};

export interface INextCharge {
  /** When to record it: 09:00 local time of the due day. */
  runAt: Date;
  /** "yyyy-MM-dd" of the due day in the user's timezone. */
  dueDate: string;
}

/** First recording time strictly after `after`. */
export const getNextCharge = (
  schedule: IRecurringSchedule,
  after: Date,
  timezone: string,
): INextCharge => {
  const localStart = startOfDay(toZonedTime(after, timezone));

  for (let offset = 0; offset <= MAX_LOOKAHEAD_DAYS; offset += 1) {
    const localDay = addDays(localStart, offset);

    if (!isDueOn(schedule, localDay)) {
      continue;
    }

    const runAt = fromZonedTime(
      set(localDay, { hours: RECURRING_CHARGE_HOUR }),
      timezone,
    );

    if (runAt.getTime() > after.getTime()) {
      return { runAt, dueDate: format(localDay, "yyyy-MM-dd") };
    }
  }

  throw new Error("Recurring schedule has no due day");
};

/** Every recording time in (after, until]. */
export const getChargesBetween = (
  schedule: IRecurringSchedule,
  after: Date,
  until: Date,
  timezone: string,
): INextCharge[] => {
  const charges: INextCharge[] = [];
  let cursor = after;

  for (;;) {
    const next = getNextCharge(schedule, cursor, timezone);

    if (next.runAt.getTime() > until.getTime()) {
      return charges;
    }

    charges.push(next);
    cursor = next.runAt;
  }
};

/** How many times a month it is paid on average. */
export const chargesPerMonth = (schedule: IRecurringSchedule) => {
  switch (schedule.frequency) {
    case "weekly":
      return 52 / 12;
    case "yearly":
      return 1 / 12;
    case "monthly":
    default:
      return 1;
  }
};

const ordinal = (day: number) => {
  const tens = day % 100;

  if (tens >= 11 && tens <= 13) {
    return `${day}th`;
  }

  switch (day % 10) {
    case 1:
      return `${day}st`;
    case 2:
      return `${day}nd`;
    case 3:
      return `${day}rd`;
    default:
      return `${day}th`;
  }
};

/** "monthly on the 1st", "every Monday", "yearly on 15 March". */
export const describeSchedule = (schedule: IRecurringSchedule) => {
  switch (schedule.frequency) {
    case "weekly":
      return `every ${WEEKDAY_NAMES[schedule.day - 1]}`;
    case "yearly":
      return `yearly on ${schedule.day} ${MONTH_NAMES[(schedule.month ?? 1) - 1]}`;
    case "monthly":
    default:
      return `monthly on the ${ordinal(schedule.day)}${schedule.day > 28 ? " (last day in shorter months)" : ""}`;
  }
};

/** "Mon, 1 Jan" */
export const formatDueDate = (dueDate: string) => {
  const [year, month, day] = dueDate.split("-").map(Number);
  return format(new Date(year, month - 1, day), "EEE, d MMM yyyy");
};

/** Parses "15.03", "15/03", "15-03" (day and month). */
export const parseDayMonth = (text: string) => {
  const match = text.trim().match(/^(\d{1,2})\s*[./\-\s]\s*(\d{1,2})$/);

  if (!match) {
    return null;
  }

  const schedule: IRecurringSchedule = {
    frequency: "yearly",
    day: Number(match[1]),
    month: Number(match[2]),
  };

  return isValidSchedule(schedule) ? schedule : null;
};

export const parseDayOfMonth = (text: string) => {
  const trimmed = text.trim();

  if (!/^\d{1,2}$/.test(trimmed)) {
    return null;
  }

  const day = Number(trimmed);
  return day >= 1 && day <= 31 ? day : null;
};
