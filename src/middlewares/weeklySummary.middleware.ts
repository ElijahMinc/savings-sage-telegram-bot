import { IBotContext } from "@/types/app-context.interface";
import { getSessionKeyFromContext } from "@/helpers/getSessionKey.helper";

export interface IWeeklySummaryScheduler {
  /** Creates the weekly summary unless the chat already has one. */
  enroll(input: {
    key: string;
    chatId: number;
    userId: number;
    timezone?: string | null;
  }): Promise<unknown>;
  /** Moves the next summary to Sunday evening in the new timezone. */
  syncTimezone(key: string, timezone?: string | null): Promise<unknown>;
}

/**
 * Turns the Sunday weekly summary on for every private chat once. Users can
 * turn it off in /remind or with the button under the summary; the session
 * flag keeps it off afterwards. Also keeps the summary on Sunday evening
 * when the user's timezone changes.
 */
export const weeklySummaryMiddleware =
  (scheduler: IWeeklySummaryScheduler) =>
  async (ctx: IBotContext, next: () => Promise<void>) => {
    const key = getSessionKeyFromContext(ctx);

    if (
      key &&
      ctx.session &&
      ctx.session.weeklySummaryEnrolled !== true &&
      ctx.chat?.type === "private" &&
      ctx.from
    ) {
      try {
        await scheduler.enroll({
          key,
          chatId: ctx.chat.id,
          userId: ctx.from.id,
          timezone: ctx.session.timezone,
        });
        ctx.session.weeklySummaryEnrolled = true;
      } catch (error) {
        console.error("Failed to turn on the weekly summary:", error);
      }
    }

    const timezoneBefore = ctx.session?.timezone;

    await next();

    if (key && ctx.session && ctx.session.timezone !== timezoneBefore) {
      try {
        await scheduler.syncTimezone(key, ctx.session.timezone);
      } catch (error) {
        console.error("Failed to move the weekly summary:", error);
      }
    }
  };
