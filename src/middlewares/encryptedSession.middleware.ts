import { MiddlewareFn } from "telegraf";
import { IBotContext } from "@/types/app-context.interface";
import { sessionsService } from "@/services/SessionService";

/**
 * Loads ctx.session from MongoDB and saves it back after the update, the
 * same way telegraf-session-mongodb did, but the stored data is encrypted.
 * Setting ctx.session to null removes the stored session.
 */
export const encryptedSessionMiddleware =
  (getKey: (ctx: IBotContext) => string | null): MiddlewareFn<IBotContext> =>
  async (ctx, next) => {
    const key = getKey(ctx);

    if (key == null) {
      await next();
      return;
    }

    ctx.session = (await sessionsService.getSessionDataByKey(key)) ?? {};

    await next();

    if (ctx.session != null) {
      await sessionsService.saveSessionData(key, ctx.session);
    }
  };
