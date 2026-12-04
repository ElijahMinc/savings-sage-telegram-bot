import { mongoDbClient } from "./connection";
import { IExpenseReminderJob } from "./schema/reminder-job.schema";
import { ITransactionRecordStored } from "./schema/transaction.schema";
import { ISessionData } from "./schema/session.schema";
import { IFxRateDocument } from "./schema/fx-rate.schema";
import { IBudgetAlertDocument } from "./schema/budget-alert.schema";
import {
  IIngestEventDocument,
  IIngestTokenDocument,
  IMerchantCategoryDocument,
} from "./schema/payment-ingest.schema";
import {
  IRecurringChargeDocument,
  IRecurringPaymentDocument,
} from "./schema/recurring-payment.schema";

export const collections = {
  reminderJobs: mongoDbClient.collection<IExpenseReminderJob>("reminder_jobs"),
  transactions:
    mongoDbClient.collection<ITransactionRecordStored>("transactions"),
  sessions: mongoDbClient.collection<ISessionData>("sessions"),
  fxRates: mongoDbClient.collection<IFxRateDocument>("fx_rates"),
  ingestTokens:
    mongoDbClient.collection<IIngestTokenDocument>("ingest_tokens"),
  ingestEvents:
    mongoDbClient.collection<IIngestEventDocument>("ingest_events"),
  merchantCategories: mongoDbClient.collection<IMerchantCategoryDocument>(
    "merchant_categories",
  ),
  recurringPayments:
    mongoDbClient.collection<IRecurringPaymentDocument>("recurring_payments"),
  recurringCharges:
    mongoDbClient.collection<IRecurringChargeDocument>("recurring_charges"),
  budgetAlerts:
    mongoDbClient.collection<IBudgetAlertDocument>("budget_alerts"),
} as const;
