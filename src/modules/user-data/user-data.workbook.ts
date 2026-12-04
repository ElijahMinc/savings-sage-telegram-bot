import XLSX from "xlsx";
import { ITransactionRecord, SessionData } from "@/types/app-context.interface";
import { IExpenseReminderJob } from "@/db/schema/reminder-job.schema";
import { IIngestTokenDocument } from "@/db/schema/payment-ingest.schema";
import {
  IRecurringPaymentDefinition,
  RecurringPaymentStatus,
} from "@/db/schema/recurring-payment.schema";

export interface IUserDataExport {
  transactions: ITransactionRecord[];
  sessions: { key: string; data: SessionData }[];
  reminders: IExpenseReminderJob[];
  phoneLinks: IIngestTokenDocument[];
  merchantCategories: {
    key: string;
    merchant: string;
    category: string;
    updatedAt: Date;
  }[];
  recurringPayments?: (IRecurringPaymentDefinition & {
    key: string;
    status: RecurringPaymentStatus;
    nextDueDate: string;
    createdAt: Date;
  })[];
}

const chatOfKey = (key: string) => key.split(":")[1] ?? "";

const toMainUnits = (minor: number | undefined) =>
  typeof minor === "number" && Number.isFinite(minor) ? minor / 100 : "";

const formatDateTime = (value: Date | string | undefined) =>
  value ? new Date(value).toISOString().replace("T", " ").slice(0, 19) : "";

const buildSheet = (rows: Record<string, unknown>[], headers: string[]) => {
  const sheet = XLSX.utils.json_to_sheet(rows, { header: headers });
  sheet["!cols"] = headers.map((header) => ({
    wch: Math.max(12, header.length + 2),
  }));
  return sheet;
};

/** Builds the .xlsx sent by /export. Never contains secrets or tokens. */
export const buildUserDataWorkbook = (data: IUserDataExport): Buffer => {
  const wb = XLSX.utils.book_new();

  XLSX.utils.book_append_sheet(
    wb,
    buildSheet(
      data.transactions.map((item) => ({
        Date: formatDateTime(item.created_date),
        Type: item.type,
        Amount: toMainUnits(item.amount),
        Currency: item.currency,
        Category: item.category ?? "",
        "Paid amount": item.original ? toMainUnits(item.original.amount) : "",
        "Paid currency": item.original?.currency ?? "",
        "Exchange rate": item.original?.rate ?? "",
        "Rate date": item.original?.rateDate ?? "",
        Chat: chatOfKey(item.key),
        ID: item.id,
      })),
      [
        "Date",
        "Type",
        "Amount",
        "Currency",
        "Category",
        "Paid amount",
        "Paid currency",
        "Exchange rate",
        "Rate date",
        "Chat",
        "ID",
      ],
    ),
    "Transactions",
  );

  XLSX.utils.book_append_sheet(
    wb,
    buildSheet(
      data.sessions.map(({ key, data: session }) => ({
        Chat: chatOfKey(key),
        "Main currency": session.baseCurrency ?? "",
        "Input currency": session.inputCurrency ?? "",
        "Monthly savings goal": toMainUnits(session.monthlySavingsGoal),
        "Saved above goal this month": toMainUnits(
          session.savingsGoalExtraAmount,
        ),
        "Carry-over amount": toMainUnits(session.savingsGoalCarryoverAmount),
        "Carry-over date": session.savingsGoalCarryoverDate ?? "",
        "Category budgets": (session.categoryBudgets ?? [])
          .map((budget) => `${budget.category}: ${budget.limit / 100}`)
          .join("; "),
        Timezone: session.timezone ?? "",
        "Last month summary shown": session.lastMonthSummaryShownFor ?? "",
      })),
      [
        "Chat",
        "Main currency",
        "Input currency",
        "Monthly savings goal",
        "Saved above goal this month",
        "Carry-over amount",
        "Carry-over date",
        "Category budgets",
        "Timezone",
        "Last month summary shown",
      ],
    ),
    "Settings",
  );

  XLSX.utils.book_append_sheet(
    wb,
    buildSheet(
      data.reminders.map((job) => ({
        Chat: chatOfKey(job.key),
        Schedule: job.scheduleType,
        "Next run (UTC)": formatDateTime(job.runAt),
        Status: job.status,
        Created: formatDateTime(job.createdAt),
      })),
      ["Chat", "Schedule", "Next run (UTC)", "Status", "Created"],
    ),
    "Reminders",
  );

  XLSX.utils.book_append_sheet(
    wb,
    buildSheet(
      [
        ...data.phoneLinks.map((link) => ({
          Item: "Phone link (/connect)",
          Chat: chatOfKey(link.key),
          Merchant: "",
          Category: "",
          Created: formatDateTime(link.createdAt),
          "Last used": formatDateTime(link.lastUsedAt),
        })),
        ...data.merchantCategories.map((row) => ({
          Item: "Remembered category",
          Chat: chatOfKey(row.key),
          Merchant: row.merchant,
          Category: row.category,
          Created: formatDateTime(row.updatedAt),
          "Last used": "",
        })),
      ],
      ["Item", "Chat", "Merchant", "Category", "Created", "Last used"],
    ),
    "Phone import",
  );

  XLSX.utils.book_append_sheet(
    wb,
    buildSheet(
      (data.recurringPayments ?? []).map((item) => ({
        Name: item.title,
        Amount: toMainUnits(item.amount),
        Currency: item.currency,
        Category: item.category,
        Frequency: item.schedule.frequency,
        Day: item.schedule.day,
        Month: item.schedule.month ?? "",
        Status: item.status,
        "Next date": item.status === "active" ? item.nextDueDate : "",
        Chat: chatOfKey(item.key),
        Created: formatDateTime(item.createdAt),
      })),
      [
        "Name",
        "Amount",
        "Currency",
        "Category",
        "Frequency",
        "Day",
        "Month",
        "Status",
        "Next date",
        "Chat",
        "Created",
      ],
    ),
    "Recurring payments",
  );

  return XLSX.write(wb, { bookType: "xlsx", type: "buffer" }) as Buffer;
};
