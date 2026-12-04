import "../register-aliases";
import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { IBotContext } from "@/types/app-context.interface";
import {
  IWeeklySummaryScheduler,
  weeklySummaryMiddleware,
} from "./weeklySummary.middleware";

const makeCtx = (
  chatType: string,
  session: IBotContext["session"] = {},
): IBotContext =>
  ({
    from: { id: 42 },
    chat: { id: 42, type: chatType },
    session,
  }) as unknown as IBotContext;

const makeScheduler = (overrides: Partial<IWeeklySummaryScheduler> = {}) => {
  const calls = {
    enroll: [] as Parameters<IWeeklySummaryScheduler["enroll"]>[0][],
    syncTimezone: [] as [string, string | null | undefined][],
  };
  const scheduler: IWeeklySummaryScheduler = {
    enroll: async (input) => {
      calls.enroll.push(input);
    },
    syncTimezone: async (key, timezone) => {
      calls.syncTimezone.push([key, timezone]);
    },
    ...overrides,
  };

  return { calls, scheduler };
};

const run = async (
  ctx: IBotContext,
  scheduler: IWeeklySummaryScheduler,
  handler: (ctx: IBotContext) => void = () => undefined,
) => {
  let nextCalled = false;
  await weeklySummaryMiddleware(scheduler)(ctx, async () => {
    nextCalled = true;
    handler(ctx);
  });
  assert.equal(nextCalled, true);
};

const silenceErrors = async (fn: () => Promise<void>) => {
  const originalError = console.error;
  console.error = () => undefined;

  try {
    await fn();
  } finally {
    console.error = originalError;
  }
};

describe("weeklySummaryMiddleware", () => {
  it("turns the summary on once for a private chat", async () => {
    const { calls, scheduler } = makeScheduler();
    const ctx = makeCtx("private", { timezone: "Europe/Berlin" });

    await run(ctx, scheduler);
    await run(ctx, scheduler);

    assert.deepEqual(calls.enroll, [
      { key: "42:42", chatId: 42, userId: 42, timezone: "Europe/Berlin" },
    ]);
    assert.equal(ctx.session.weeklySummaryEnrolled, true);
    assert.deepEqual(calls.syncTimezone, []);
  });

  it("leaves groups and users who were already enrolled alone", async () => {
    const { calls, scheduler } = makeScheduler();

    await run(makeCtx("group"), scheduler);
    await run(makeCtx("private", { weeklySummaryEnrolled: true }), scheduler);

    assert.deepEqual(calls.enroll, []);
  });

  it("tries again on the next message when enrolling fails", async () => {
    const { scheduler } = makeScheduler({
      enroll: async () => {
        throw new Error("mongo down");
      },
    });
    const ctx = makeCtx("private");

    await silenceErrors(() => run(ctx, scheduler));

    assert.equal(ctx.session.weeklySummaryEnrolled, undefined);
  });

  it("moves the summary when the timezone changes", async () => {
    const { calls, scheduler } = makeScheduler();
    const ctx = makeCtx("private", {
      weeklySummaryEnrolled: true,
      timezone: "UTC",
    });

    await run(ctx, scheduler, (c) => {
      c.session.timezone = "Asia/Tokyo";
    });

    assert.deepEqual(calls.syncTimezone, [["42:42", "Asia/Tokyo"]]);
  });
});
