import type { Telegram } from "telegraf";

export type SendMessageExtra = Parameters<Telegram["sendMessage"]>[2];

export interface IMessageSender {
  sendMessage(
    chatId: number,
    text: string,
    extra?: SendMessageExtra,
  ): Promise<void>;
  sendDocument(
    chatId: number,
    document: { source: NodeJS.ReadableStream; filename: string },
    caption?: string,
  ): Promise<void>;
}
