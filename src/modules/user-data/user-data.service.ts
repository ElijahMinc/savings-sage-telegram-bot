import { collections } from "@/db/collections";
import { transactionRepository } from "@/modules/transaction/transaction.repository";
import { sessionsService } from "@/services/SessionService";
import { decryptValue } from "@/security/data-crypto";
import { IUserDataExport } from "./user-data.workbook";
import { IRecurringPaymentDefinition } from "@/db/schema/recurring-payment.schema";

/**
 * Data is stored per "<telegram user id>:<chat id>". A user's data is every
 * key that starts with their Telegram id, in any chat they used the bot in.
 */
export const userKeyFilter = (telegramUserId: number) => ({
  key: { $regex: `^${Math.trunc(telegramUserId)}:` },
});

export interface IDeleteResult {
  transactions: number;
  recurringPayments: number;
  settings: number;
  reminders: number;
  phoneLinks: number;
  importedPayments: number;
  merchantCategories: number;
  budgetAlerts: number;
}

export class UserDataService {
  private async getKeys(telegramUserId: number) {
    const filter = userKeyFilter(telegramUserId);
    const lists = await Promise.all([
      collections.transactions.distinct("key", filter),
      collections.sessions.distinct("key", filter),
      collections.reminderJobs.distinct("key", filter),
      collections.ingestTokens.distinct("key", filter),
      collections.ingestEvents.distinct("key", filter),
      collections.merchantCategories.distinct("key", filter),
      collections.recurringPayments.distinct("key", filter),
    ]);

    return [...new Set(lists.flat())];
  }

  async collect(telegramUserId: number): Promise<IUserDataExport> {
    const keys = await this.getKeys(telegramUserId);

    if (!keys.length) {
      return {
        transactions: [],
        sessions: [],
        reminders: [],
        phoneLinks: [],
        merchantCategories: [],
        recurringPayments: [],
      };
    }

    const byKeys = { key: { $in: keys } };
    const [
      transactions,
      sessions,
      reminders,
      phoneLinks,
      merchants,
      recurringPayments,
    ] = await Promise.all([
        transactionRepository.getAllByKeys(keys),
        sessionsService.getAllByKeys(keys),
        collections.reminderJobs.find(byKeys).toArray(),
        collections.ingestTokens.find(byKeys).toArray(),
        collections.merchantCategories.find(byKeys).toArray(),
        collections.recurringPayments.find(byKeys).toArray(),
      ]);

    return {
      transactions,
      sessions,
      reminders,
      phoneLinks,
      merchantCategories: merchants.map((doc) => ({
        key: doc.key,
        merchant: decryptValue<string>(doc.merchant),
        category: decryptValue<string>(doc.category),
        updatedAt: doc.updatedAt,
      })),
      recurringPayments: recurringPayments.map((doc) => ({
        ...decryptValue<IRecurringPaymentDefinition>(doc.definition),
        key: doc.key,
        status: doc.status,
        nextDueDate: doc.nextDueDate,
        createdAt: doc.createdAt,
      })),
    };
  }

  /** Deletes everything stored for this Telegram user, in every chat. */
  async deleteAll(telegramUserId: number): Promise<IDeleteResult> {
    const filter = userKeyFilter(telegramUserId);
    const [
      transactions,
      settings,
      reminders,
      phoneLinks,
      importedPayments,
      merchantCategories,
      recurringPayments,
      budgetAlerts,
    ] = await Promise.all([
      collections.transactions.deleteMany(filter),
      collections.sessions.deleteMany(filter),
      collections.reminderJobs.deleteMany(filter),
      collections.ingestTokens.deleteMany(filter),
      collections.ingestEvents.deleteMany(filter),
      collections.merchantCategories.deleteMany(filter),
      collections.recurringPayments.deleteMany(filter),
      collections.budgetAlerts.deleteMany(filter),
      collections.recurringCharges.deleteMany(filter),
    ]);

    return {
      transactions: transactions.deletedCount,
      settings: settings.deletedCount,
      reminders: reminders.deletedCount,
      phoneLinks: phoneLinks.deletedCount,
      importedPayments: importedPayments.deletedCount,
      merchantCategories: merchantCategories.deletedCount,
      recurringPayments: recurringPayments.deletedCount,
      budgetAlerts: budgetAlerts.deletedCount,
    };
  }
}

export const userDataService = new UserDataService();
