import { TransactionType } from "@/types/app-context.interface";

/** A phone link for automatic payment import. Only the token hash is stored. */
export interface IIngestTokenDocument {
  tokenHash: string;
  key: string;
  chatId: number;
  createdAt: Date;
  lastUsedAt?: Date;
}

/**
 * One imported payment, kept for a while to drop repeats and for buttons.
 * `fingerprint` is a keyed hash; `merchant` and `categories` are encrypted
 * (plain in events saved before encryption, which expire within a week).
 */
export interface IIngestEventDocument {
  key: string;
  fingerprint: string;
  transactionId: number;
  transactionType: TransactionType;
  merchant?: string;
  categories: string[] | string;
  createdAt: Date;
}

/**
 * Category the user picked for a merchant, reused for its next payments.
 * Looked up by `merchantHash` (keyed hash of the normalized name); `merchant`
 * and `category` are encrypted. Legacy documents have no `merchantHash` and
 * plain values until the migration rewrites them.
 */
export interface IMerchantCategoryDocument {
  key: string;
  merchantHash?: string;
  merchant: string;
  category: string;
  updatedAt: Date;
}
