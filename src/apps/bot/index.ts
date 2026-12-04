/* eslint-disable @typescript-eslint/no-explicit-any */
import "dotenv/config";

import "../../register-aliases";

import { Scenes, Telegraf } from "telegraf";
import { Command } from "@commands/command.class";
import { StartCommand } from "@commands/start.command";
import { commands } from "@/constants";
import { IConfigService } from "@config/config.interface";
import { ConfigService } from "@config/config.service";
import { IBotContext } from "@/types/app-context.interface";
import { Scenario } from "@scenes/scene.class";
import { TransactionCommand } from "@commands/transaction.command";
import { ExpenseTransactionScene } from "@scenes/expense-transaction.scene";
import { IncomeTransactionScene } from "@scenes/income-transaction.scene";
import { TransactionsScene } from "@scenes/transactions.scene";
import { SavingsGoalScene } from "@scenes/savings-goal.scene";
import { AnalyticsScene } from "@scenes/analytics.scene";
import { XLMXCommand } from "@commands/xlmx.command";
import { ReminderCommand } from "@commands/reminder.command";
import { BalanceCommand } from "@commands/balance.command";
import { WeekCommand } from "@commands/week.command";
import { SavingsGoalCommand } from "@commands/limit.command";
import { BudgetCommand } from "@commands/budget.command";
import { HistoryCommand } from "@commands/history.command";
import { CurrencyCommand } from "@commands/currency.command";
import { ConnectCommand, getIngestPublicUrl } from "@commands/connect.command";
import { PrivacyCommand } from "@commands/privacy.command";
import { RecurringCommand } from "@commands/recurring.command";
import { RecurringPaymentScene } from "@scenes/recurring-payment.scene";
import { startPaymentIngestServer } from "@/modules/payment-ingest/payment-ingest.server";
import { connectToMongo, disconnectFromMongo } from "../../db/connection";
import { encryptedSessionMiddleware } from "@middlewares/encryptedSession.middleware";
import { assertDataEncryptionConfigured } from "@/security/data-crypto";
import { defaultSessionMiddleware } from "@middlewares/defaultSession.middleware";
import { monthSummaryMiddleware } from "@middlewares/monthSummary.middleware";
import { weeklySummaryMiddleware } from "@middlewares/weeklySummary.middleware";
import { expenseReminderService } from "@/modules/expense-reminder/expense-reminder.service";
import { getSessionKeyFromContext } from "@helpers/getSessionKey.helper";
import { ensureAllIndexes } from "@/db/initialize";
import { registerGracefulShutdown } from "@helpers/gracefulShutdown.helper";
import { registerProcessErrorHandlers } from "@helpers/processErrorHandlers.helper";

registerProcessErrorHandlers("bot");

class Bot {
  bot: Telegraf<IBotContext>;
  commands: Command[] = [];
  scenarios: Scenario[] = [];

  constructor(private readonly configService: IConfigService) {
    this.bot = new Telegraf<IBotContext>(
      process.env.BOT_TOKEN! || this.configService.get("BOT_TOKEN"),
    );

    // Update logs contain what users type (amounts, categories), so they are
    // off unless LOG_UPDATES=1 is set for debugging.
    if (process.env.LOG_UPDATES === "1") {
      this.bot.use(Telegraf.log());
    }

    // Without this, Telegraf rethrows any handler error, which stops polling
    // and brings the whole bot process down.
    this.bot.catch(async (error, ctx) => {
      console.error(
        `Error while handling update ${ctx.update?.update_id}:`,
        error,
      );

      try {
        if (ctx.callbackQuery) {
          await ctx.answerCbQuery().catch(() => undefined);
        }

        if (ctx.chat) {
          await ctx.reply("Something went wrong. Please try again.");
        }
      } catch (replyError) {
        console.error("Failed to notify user about the error:", replyError);
      }
    });

    // this.bot.use(
    //   new LocalSession<SessionData>({
    //     database: "sessions.json",
    //   }).middleware()
    // ); // LOCAL SESSION
  }

  init() {
    this.bot.telegram.setMyCommands(commands).catch((error) => {
      console.error("Failed to set bot commands:", error);
    });

    this.commands = [
      // Must come before Reminder (location) and Start (free text) handlers.
      new CurrencyCommand(this.bot),
      new ConnectCommand(this.bot),
      new PrivacyCommand(this.bot),
      new RecurringCommand(this.bot),

      // Scene to commands trigger
      new XLMXCommand(this.bot),
      new BalanceCommand(this.bot),
      new WeekCommand(this.bot),
      new SavingsGoalCommand(this.bot),
      new BudgetCommand(this.bot),
      new HistoryCommand(this.bot),
      new ReminderCommand(this.bot),
      new TransactionCommand(this.bot),

      // START
      new StartCommand(this.bot),
    ];

    this.scenarios = [
      new ExpenseTransactionScene(),
      new IncomeTransactionScene(),
      new TransactionsScene(),
      new SavingsGoalScene(),
      new AnalyticsScene(),
      new RecurringPaymentScene(),
    ];
    const scenes: any[] = [];

    this.scenarios.forEach((scenario) => {
      scenario.handle();
      scenes.push(scenario.scene);
    });

    const stages: any = new Scenes.Stage(scenes);

    this.bot.use(stages.middleware());

    for (const command of this.commands) {
      command.handle();
    }

    // expenseReminderWorker.start(this.bot);

    console.time("Launching bot time");
    this.bot
      .launch(() => console.timeEnd("Launching bot time"))
      .catch((error) => {
        console.error("Bot polling stopped:", error);
        process.exit(1);
      });
  }
}

const bot = new Bot(new ConfigService());

const start = async () => {
  try {
    assertDataEncryptionConfigured();
    await connectToMongo();
    await ensureAllIndexes();

    bot.bot.use(encryptedSessionMiddleware(getSessionKeyFromContext));
    bot.bot.use(defaultSessionMiddleware());
    bot.bot.use(monthSummaryMiddleware());
    bot.bot.use(
      weeklySummaryMiddleware({
        enroll: (input) => expenseReminderService.enrollInWeeklySummary(input),
        syncTimezone: (key, timezone) =>
          expenseReminderService.syncWeeklySummaryTimezone(key, timezone),
      }),
    );

    bot.init();

    const ingestServer = getIngestPublicUrl()
      ? startPaymentIngestServer(
          bot.bot.telegram,
          Number(process.env.INGEST_PORT ?? process.env.PORT ?? 3001),
        )
      : null;

    registerGracefulShutdown(async (signal) => {
      bot.bot.stop(signal);
      ingestServer?.close();
      await disconnectFromMongo();
    });
  } catch (error) {
    console.error("Failed to start bot", error);
    process.exit(1);
  }
};

start();
