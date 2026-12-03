export interface IFxRateDocument {
  base: string;
  quote: string;
  /** "yyyy-MM-dd" */
  date: string;
  rate: number;
}
