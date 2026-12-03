import { SessionData } from "@/types/app-context.interface";
import { mongoDbClient } from "@/db/connection";
import {
  decodeSessionData,
  encodeSessionData,
  ISession,
} from "./session.codec";

export type { ISession } from "./session.codec";

export class SessionsService {
  protected sessionsData = mongoDbClient.collection<ISession>("sessions");
  constructor() {}

  get sessions() {
    return this.sessionsData;
  }

  async getSessionDataByKey(key: string): Promise<SessionData | null> {
    const session = await this.sessionsData.findOne<ISession>({ key });
    return session ? decodeSessionData(session.data) : null;
  }

  async saveSessionData(key: string, data: SessionData) {
    await this.sessionsData.updateOne(
      { key },
      { $set: { data: encodeSessionData(data) } },
      { upsert: true },
    );
  }

  async getAllByKeys(keys: string[]) {
    const sessions = await this.sessionsData
      .find({ key: { $in: keys } })
      .toArray();

    return sessions.map((session) => ({
      key: session.key,
      data: decodeSessionData(session.data),
    }));
  }
}

export const sessionsService = new SessionsService();
