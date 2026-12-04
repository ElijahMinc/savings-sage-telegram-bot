import "dotenv/config";

import "../../register-aliases";

import { IConfigService } from "@config/config.interface";
import { ConfigService } from "@config/config.service";
import { IBotContext } from "@/types/app-context.interface";
import { connectToMongo, disconnectFromMongo } from "@/db/connection";

import { Telegraf } from "telegraf";
import { ensureAllIndexes } from "@/db/initialize";
import { assertDataEncryptionConfigured } from "@/security/data-crypto";
import {
  expenseReminderWorker,
  TelegramExpenseReminderSender,
} from "@/modules/expense-reminder";
import { recurringPaymentWorker } from "@/modules/recurring-payment/recurring-payment.worker";
import { registerGracefulShutdown } from "@/helpers/gracefulShutdown.helper";
import { registerProcessErrorHandlers } from "@/helpers/processErrorHandlers.helper";

registerProcessErrorHandlers("worker");

class WorkerApp {
  private readonly bot: Telegraf<IBotContext>;

  constructor(private readonly configService: IConfigService) {
    this.bot = new Telegraf<IBotContext>(this.configService.get("BOT_TOKEN"));
  }

  async init() {
    assertDataEncryptionConfigured();
    await connectToMongo();
    await ensureAllIndexes();

    expenseReminderWorker.run(new TelegramExpenseReminderSender(this.bot));
    recurringPaymentWorker.run(this.bot.telegram);
  }
}

const workerApp = new WorkerApp(new ConfigService());

const start = async () => {
  try {
    console.time("Launching worker");
    await workerApp.init();
    console.timeEnd("Launching worker");

    registerGracefulShutdown(async () => {
      await Promise.all([
        expenseReminderWorker.stop(),
        recurringPaymentWorker.stop(),
      ]);
      await disconnectFromMongo();
    });
  } catch (error) {
    console.error("Failed to start worker app", error);
    process.exit(1);
  }
};

void start();
