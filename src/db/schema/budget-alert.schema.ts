/**
 * Highest budget warning already sent for a category in a month, so each
 * warning is sent once. `categoryHash` is a keyed hash of the category name:
 * the name itself is not stored here.
 */
export interface IBudgetAlertDocument {
  key: string;
  /** "yyyy-MM". */
  month: string;
  categoryHash: string;
  /** 70 or 100. */
  level: number;
  updatedAt: Date;
}
