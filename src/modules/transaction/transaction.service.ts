import {
  IAmountData,
  ITransactionRecord,
  TransactionType,
} from "@/types/app-context.interface";
import {
  transactionRepository,
  TransactionUpdate,
} from "./transaction.repository";

export class TransactionService {
  private readonly repository = transactionRepository;

  private normalizeTransaction(record: ITransactionRecord): ITransactionRecord {
    const category =
      typeof record.category === "string" && record.category.trim().length
        ? record.category
        : "Other";

    const { ...rest } = record;

    return {
      ...rest,
      category,
    } as ITransactionRecord;
  }

  private async getTransactionsByType(key: string, type: TransactionType) {
    const items = await this.repository.getTransactionsByType(key, type);
    return items.map((item) => this.normalizeTransaction(item));
  }

  private async addTransaction(
    key: string,
    type: TransactionType,
    transaction: IAmountData,
  ) {
    await this.repository.addTransaction(key, type, transaction);
  }

  private async deleteTransactionById(
    key: string,
    type: TransactionType,
    id: number,
  ) {
    return await this.repository.deleteTransactionById(key, type, id);
  }

  private async updateTransactionById(
    key: string,
    type: TransactionType,
    id: number,
    update: TransactionUpdate,
  ) {
    return await this.repository.updateTransactionById(key, type, id, update);
  }

  private async clearTransactionsByType(key: string, type: TransactionType) {
    await this.repository.clearTransactionsByType(key, type);
  }

  async getExpensesByKey(key: string) {
    return await this.getTransactionsByType(key, "expense");
  }

  async getIncomeByKey(key: string) {
    return await this.getTransactionsByType(key, "income");
  }

  async addExpense(key: string, transaction: IAmountData) {
    await this.addTransaction(key, "expense", transaction);
  }

  async addIncome(key: string, transaction: IAmountData) {
    await this.addTransaction(key, "income", transaction);
  }

  async getExpenseById(key: string, id: number) {
    const item = await this.repository.getTransactionById(key, "expense", id);
    return item ? this.normalizeTransaction(item) : null;
  }

  async deleteExpenseById(key: string, id: number) {
    return await this.deleteTransactionById(key, "expense", id);
  }

  async deleteIncomeById(key: string, id: number) {
    return await this.deleteTransactionById(key, "income", id);
  }

  async clearExpensesByKey(key: string) {
    await this.clearTransactionsByType(key, "expense");
  }

  async clearIncomeByKey(key: string) {
    await this.clearTransactionsByType(key, "income");
  }

  async getTransactionsPageByKey(key: string, page: number, pageSize: number) {
    const { total, items } = await this.repository.getTransactionsPageByKey(
      key,
      page,
      pageSize,
    );

    return {
      total,
      items: items.map((item) => this.normalizeTransaction(item)),
    };
  }

  async updateExpenseById(key: string, id: number, update: TransactionUpdate) {
    return await this.updateTransactionById(key, "expense", id, update);
  }

  async updateIncomeById(key: string, id: number, update: TransactionUpdate) {
    return await this.updateTransactionById(key, "income", id, update);
  }

  async getAllByKey(key: string) {
    const items = await this.repository.getAllByKey(key);
    return items.map((item) => this.normalizeTransaction(item));
  }

  async bulkUpdateMoney(
    key: string,
    updates: Parameters<typeof transactionRepository.bulkUpdateMoney>[1],
  ) {
    await this.repository.bulkUpdateMoney(key, updates);
  }

  async hasAnyTransactions(key: string) {
    return (await this.repository.countByKey(key)) > 0;
  }

  async sumExpensesInRange(key: string, start: Date, end: Date) {
    return this.repository.sumInRange(key, "expense", start, end);
  }

  async sumIncomeInRange(key: string, start: Date, end: Date) {
    return this.repository.sumInRange(key, "income", start, end);
  }

  async getFirstRecordDate(key: string) {
    return this.repository.getFirstRecordDate(key);
  }

  async listExpensesInRange(key: string, start: Date, end: Date) {
    return this.repository.listInRange(key, "expense", start, end);
  }

  async sumExpensesByCategoryInRange(key: string, start: Date, end: Date) {
    return this.repository.sumByCategoryInRange(key, "expense", start, end);
  }

  async countTransactionsInRange(key: string, start: Date, end: Date) {
    const [expenses, income] = await Promise.all([
      this.repository.countInRange(key, "expense", start, end),
      this.repository.countInRange(key, "income", start, end),
    ]);

    return expenses + income;
  }
}

export const transactionService = new TransactionService();
