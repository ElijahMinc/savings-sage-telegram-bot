import { ITransactionRecordStored } from "@/db/schema/transaction.schema";
import {
  IAmountData,
  IOriginalMoney,
  ITransactionRecord,
} from "@/types/app-context.interface";
import { decryptValue, encryptValue } from "@/security/data-crypto";

/** Fields that never leave the bot unencrypted. */
const ENCRYPTED_FIELDS = new Set(["amount", "category", "original"]);

export const encodeField = (field: string, value: unknown) =>
  ENCRYPTED_FIELDS.has(field) ? encryptValue(value) : value;

export const encodeTransaction = (
  transaction: IAmountData,
): Omit<ITransactionRecordStored, "key" | "type"> => {
  const { amount, category, original, ...rest } = transaction;

  return {
    ...rest,
    amount: encryptValue(amount),
    category: encryptValue(category),
    ...(original ? { original: encryptValue(original) } : {}),
  };
};

/** Reads encrypted and legacy plain records alike. */
export const decodeTransaction = (
  record: ITransactionRecordStored,
): ITransactionRecord => {
  const { amount, category, original, ...rest } = record;
  const decodedCategory =
    category == null ? undefined : decryptValue<string>(category);
  const decodedOriginal =
    original == null ? undefined : decryptValue<IOriginalMoney>(original);

  return {
    ...rest,
    amount: Number(decryptValue<number>(amount)),
    category: decodedCategory as string,
    ...(decodedOriginal ? { original: decodedOriginal } : {}),
  };
};
