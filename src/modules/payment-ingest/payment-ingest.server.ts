import express, { Request, Response } from "express";
import { Telegram } from "telegraf";
import { paymentIngestService } from "./payment-ingest.service";
import {
  buildFxUnavailableMessage,
  buildImportedPaymentMessage,
  buildUnreadablePaymentMessage,
} from "./payment-ingest.messages";
import { IIngestPayload } from "./payment.parser";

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

/** Accepts JSON, or JSON sent as plain text, which some Android apps do. */
const readPayload = (body: unknown): IIngestPayload => {
  if (typeof body === "string") {
    try {
      const parsed = JSON.parse(body);
      return parsed && typeof parsed === "object" ? parsed : { text: body };
    } catch {
      return { text: body };
    }
  }

  return body && typeof body === "object" ? (body as IIngestPayload) : {};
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
            .sendMessage(result.chatId, buildFxUnavailableMessage(result.raw))
            .catch((error) =>
              console.error("Failed to notify about FX failure:", error),
            );
          res
            .status(503)
            .json({ ok: false, error: "exchange_rate_unavailable" });
          return;
        case "unreadable":
          await telegram
            .sendMessage(
              result.chatId,
              buildUnreadablePaymentMessage(result.raw),
            )
            .catch((error) =>
              console.error(
                "Failed to notify about unreadable payment:",
                error,
              ),
            );
          res.status(422).json({ ok: false, error: "amount_not_found" });
          return;
        case "recorded": {
          const { text, keyboard } = buildImportedPaymentMessage(result);
          await telegram
            .sendMessage(result.chatId, text, keyboard)
            .catch((error) =>
              console.error("Failed to notify about imported payment:", error),
            );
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
