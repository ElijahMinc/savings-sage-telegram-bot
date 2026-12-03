import { TransactionType } from "@/types/app-context.interface";

/** A phone link for automatic payment import. Only the token hash is stored. */
export interface IIngestTokenDocument {
  tokenHash: string;
  key: string;
  chatId: number;
  createdAt: Date;
  lastUsedAt?: Date;
}

/** One imported payment, kept for a while to drop repeats and for buttons. */
export interface IIngestEventDocument {
  key: string;
  fingerprint: string;
  transactionId: number;
  transactionType: TransactionType;
  merchant?: string;
  categories: string[];
  createdAt: Date;
}

/** Category the user picked for a merchant, reused for its next payments. */
export interface IMerchantCategoryDocument {
  key: string;
  merchant: string;
  category: string;
  updatedAt: Date;
}
