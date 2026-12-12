import express, { Request, Response } from "express";
import { Telegram } from "telegraf";
import { paymentIngestService } from "./payment-ingest.service";
import {
  buildFxUnavailableMessage,
  buildImportedPaymentMessage,
  buildRejectedPaymentMessage,
} from "./payment-ingest.messages";
import { notifyIfRecurringDuplicate } from "@/modules/recurring-payment/recurring-payment.duplicates";
import { getDailyLimitStatusSafely } from "@/modules/daily-limit";
import { sessionsService } from "@/services/SessionService";

const RATE_LIMIT_PER_MINUTE = 30;
const hits = new Map<string, { minute: number; count: number }>();

const isRateLimited = (token: string) => {
  const minute = Math.floor(Date.now() / 60_000);
  const entry = hits.get(token);

  if (!entry || entry.minute !== minute) {
    hits.set(token, { minute, count: 1 });
    return false;
  }

  entry.count += 1;
  return entry.count > RATE_LIMIT_PER_MINUTE;
};

/**
 * Accepts JSON, or JSON sent as plain text, which some Android apps do.
 * Anything else becomes an unexpected field and is rejected unread.
 */
const readPayload = (body: unknown): Record<string, unknown> => {
  if (typeof body === "string") {
    try {
      const parsed = JSON.parse(body);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? parsed
        : { body: null };
    } catch {
      return { body: null };
    }
  }

  return body && typeof body === "object" && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : {};
};

export const createPaymentIngestApp = (telegram: Telegram) => {
  const app = express();

  app.disable("x-powered-by");
  app.use(express.json({ limit: "16kb" }));
  app.use(express.text({ limit: "16kb", type: ["text/*"] }));

  app.get("/health", (_req, res) => {
    res.json({ ok: true });
  });

  app.post("/api/ingest/:token", async (req: Request, res: Response) => {
    const { token } = req.params;

    if (!token || token.length > 100 || isRateLimited(token)) {
      res.status(429).json({ ok: false, error: "too_many_requests" });
      return;
    }

    try {
      const result = await paymentIngestService.ingest(
        token,
        readPayload(req.body),
      );

      switch (result.status) {
        case "unauthorized":
          res.status(401).json({ ok: false, error: "unknown_link" });
          return;
        case "duplicate":
          res.json({ ok: true, duplicate: true });
          return;
        case "fx_unavailable":
          await telegram
            .sendMessage(result.chatId, buildFxUnavailableMessage(result))
            .catch((error) =>
              console.error("Failed to notify about FX failure:", error),
            );
          res
            .status(503)
            .json({ ok: false, error: "exchange_rate_unavailable" });
          return;
        case "rejected":
          await telegram
            .sendMessage(
              result.chatId,
              buildRejectedPaymentMessage(result.reason),
            )
            .catch((error) =>
              console.error("Failed to notify about rejected payment:", error),
            );
          res.status(422).json({ ok: false, error: result.reason.error });
          return;
        case "recorded": {
          const limitStatus =
            result.type === "expense"
              ? await getDailyLimitStatusSafely(
                  result.key,
                  await sessionsService
                    .getSessionDataByKey(result.key)
                    .catch(() => null),
                  result.transaction.created_date,
                )
              : null;
          const { text, keyboard } = buildImportedPaymentMessage({
            ...result,
            limitStatus: limitStatus?.text,
          });
          await telegram
            .sendMessage(result.chatId, text, keyboard)
            .catch((error) =>
              console.error("Failed to notify about imported payment:", error),
            );
          if (result.budgetAlert) {
            await telegram
              .sendMessage(result.chatId, result.budgetAlert)
              .catch((error) =>
                console.error("Failed to send budget warning:", error),
              );
          }
          await notifyIfRecurringDuplicate(telegram, result);
          res.json({ ok: true, id: result.transaction.id });
          return;
        }
      }
    } catch (error) {
      console.error("Payment import failed:", error);
      res.status(500).json({ ok: false, error: "internal_error" });
    }
  });

  return app;
};

/** Starts the HTTP endpoint phones send payments to. */
export const startPaymentIngestServer = (telegram: Telegram, port: number) => {
  const server = createPaymentIngestApp(telegram).listen(port, () => {
    console.log(`Payment import endpoint listening on port ${port}`);
  });

  return server;
};
