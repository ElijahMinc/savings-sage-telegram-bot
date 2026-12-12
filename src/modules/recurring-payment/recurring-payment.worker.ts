import cron, { ScheduledTask } from "node-cron";
import { Telegram } from "telegraf";
import { checkBudgetSafely } from "@/modules/category-budget";
import { sessionsService } from "@/services/SessionService";
import { getDailyLimitStatusSafely } from "@/modules/daily-limit";
import { recurringPaymentService } from "./recurring-payment.service";
import {
  buildChargeFailedMessage,
  buildChargeRecordedMessage,
} from "./recurring-payment.messages";

/**
 * Records recurring payments on their due day. Payments are due at 09:00
 * local time; checking every five minutes is plenty and costs one indexed
 * query when nothing is due.
 */
class RecurringPaymentWorker {
  public name = "RecurringPaymentWorker";
  private task: ScheduledTask | null = null;
  private isTicking = false;
  private isStopping = false;

  run(telegram: Telegram) {
    if (this.task) {
      return;
    }

    void this.tick(telegram);

    this.task = cron.schedule("*/5 * * * *", async () => {
      await this.tick(telegram);
    });
  }

  async stop() {
    this.isStopping = true;
    this.task?.stop();
    this.task = null;

    while (this.isTicking) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  private async notify(
    telegram: Telegram,
    chatId: number,
    text: string,
    extra?: Parameters<Telegram["sendMessage"]>[2],
  ) {
    await telegram.sendMessage(chatId, text, extra).catch((error) => {
      console.error(`[${this.name}] Failed to notify chat:`, error);
    });
  }

  private async tick(telegram: Telegram) {
    if (this.isTicking) {
      return;
    }

    this.isTicking = true;

    try {
      while (!this.isStopping) {
        const doc = await recurringPaymentService.claimNextDue(new Date());

        if (!doc) {
          break;
        }

        try {
          const outcome = await recurringPaymentService.charge(doc);

          if (outcome.status === "recorded") {
            const session = await sessionsService
              .getSessionDataByKey(doc.key)
              .catch(() => null);
            const limitStatus = await getDailyLimitStatusSafely(
              doc.key,
              session,
              outcome.transaction.created_date,
            );
            const { text, keyboard } = buildChargeRecordedMessage({
              ...outcome,
              limitStatus: limitStatus?.text,
            });
            await this.notify(telegram, doc.chatId, text, keyboard);

            const budgetAlert = session
              ? await checkBudgetSafely({
                  key: doc.key,
                  session,
                  category: outcome.transaction.category,
                  now: outcome.transaction.created_date,
                })
              : null;

            if (budgetAlert) {
              await this.notify(telegram, doc.chatId, budgetAlert);
            }
          } else if (outcome.status === "gave_up") {
            const payment = await recurringPaymentService.get(
              doc.key,
              outcome.payment.id,
            );
            await this.notify(
              telegram,
              doc.chatId,
              buildChargeFailedMessage(payment ?? outcome.payment),
            );
          }
        } catch (error) {
          console.error(`[${this.name}] Failed to record payment:`, error);
          await recurringPaymentService
            .releaseAfterError(doc, error)
            .catch(() => undefined);
        }
      }
    } catch (error) {
      console.error(`[${this.name}] Tick failed:`, error);
    } finally {
      this.isTicking = false;
    }
  }
}

export const recurringPaymentWorker = new RecurringPaymentWorker();
