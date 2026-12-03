import { isAfter, isValid, startOfMonth } from "date-fns";

/**
 * Parses a month typed by the user: "2026-11", "11.2026", "11/2026",
 * "11-2026" or just "11" (the most recent November that is not in the future).
 * Returns the first day of the month, or null for invalid or future months.
 */
export const parseMonthInput = (
  input: string,
  now: Date = new Date(),
): Date | null => {
  const text = input.trim();
  let year: number;
  let month: number;

  const yearFirst = text.match(/^(\d{4})[-./](\d{1,2})$/);
  const monthFirst = text.match(/^(\d{1,2})[-./](\d{4})$/);
  const monthOnly = text.match(/^(\d{1,2})$/);

  if (yearFirst) {
    year = Number(yearFirst[1]);
    month = Number(yearFirst[2]);
  } else if (monthFirst) {
    month = Number(monthFirst[1]);
    year = Number(monthFirst[2]);
  } else if (monthOnly) {
    month = Number(monthOnly[1]);
    year = now.getFullYear();

    if (month > now.getMonth() + 1) {
      year -= 1;
    }
  } else {
    return null;
  }

  if (month < 1 || month > 12) {
    return null;
  }

  const date = new Date(year, month - 1, 1);

  if (!isValid(date) || isAfter(date, startOfMonth(now))) {
    return null;
  }

  return date;
};
