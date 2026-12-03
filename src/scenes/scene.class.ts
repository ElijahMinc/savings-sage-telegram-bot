import { SceneContexts } from "@/types/app-context.interface";
import { Scenes } from "telegraf";

export abstract class Scenario {
  scene:
    | Scenes.BaseScene<
        SceneContexts<
          | "ExpenseTransactionScene"
          | "IncomeTransactionScene"
          | "TransactionsScene"
          | "InputScene"
        >
      >
    | undefined;

  abstract handle(): void;

  get scenarios() {
    return this.scene;
  }
}
