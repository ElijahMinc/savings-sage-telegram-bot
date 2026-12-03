import { transactionService } from "@/modules/transaction";
import { CategoryBudgetService } from "./category-budget.service";
import { mongoBudgetAlertStore } from "./category-budget.store";

export * from "./category-budget";
export {
  CategoryBudgetService,
  type IBudgetAlertStore,
} from "./category-budget.service";

export const categoryBudgetService = new CategoryBudgetService(
  mongoBudgetAlertStore,
  (key, start, end) =>
    transactionService.sumExpensesByCategoryInRange(key, start, end),
);

/** Never lets a budget check break recording an expense. */
export const checkBudgetSafely = async (
  input: Parameters<CategoryBudgetService["checkAfterExpense"]>[0],
) => {
  try {
    return await categoryBudgetService.checkAfterExpense(input);
  } catch (error) {
    console.error("Budget check failed:", error);
    return null;
  }
};
