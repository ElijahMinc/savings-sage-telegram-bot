/**
 * Decides whether a phone payment and a recurring payment are the same thing
 * ("NETFLIX.COM" and "Netflix"): same money, and names that overlap.
 */
const normalizeName = (name: string) =>
  name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

const MIN_OVERLAP = 3;

export const namesMatch = (a?: string | null, b?: string | null) => {
  if (!a || !b) {
    return false;
  }

  const left = normalizeName(a);
  const right = normalizeName(b);

  if (!left || !right) {
    return false;
  }

  const compactLeft = left.replace(/ /g, "");
  const compactRight = right.replace(/ /g, "");
  const [shorter, longer] =
    compactLeft.length <= compactRight.length
      ? [compactLeft, compactRight]
      : [compactRight, compactLeft];

  if (shorter.length >= MIN_OVERLAP && longer.includes(shorter)) {
    return true;
  }

  const leftWords = new Set(left.split(" ").filter((w) => w.length >= 4));
  return right
    .split(" ")
    .some((word) => word.length >= 4 && leftWords.has(word));
};

export interface IPaidMoney {
  amount: number;
  currency: string;
}

/**
 * Same amount in the same currency. A phone payment without a merchant
 * matches on money alone; with one, the names must overlap too.
 */
export const isSamePayment = (
  recurring: IPaidMoney & { title: string },
  payment: IPaidMoney & { merchant?: string | null },
) =>
  recurring.amount === payment.amount &&
  recurring.currency === payment.currency &&
  (!payment.merchant || namesMatch(recurring.title, payment.merchant));
