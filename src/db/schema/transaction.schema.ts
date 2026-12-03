import {
  IOriginalMoney,
  ITransactionRecord,
} from "@/types/app-context.interface";

/**
 * A transaction as stored in MongoDB. `amount`, `category` and `original` are
 * encrypted strings (see security/data-crypto); records saved before
 * encryption still hold plain values until the migration rewrites them.
 */
export type ITransactionRecordStored = Omit<
  ITransactionRecord,
  "amount" | "category" | "original"
> & {
  amount: number | string;
  category?: string;
  original?: IOriginalMoney | string;
};
