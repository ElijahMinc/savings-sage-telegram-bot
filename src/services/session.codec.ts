import { SessionData } from "@/types/app-context.interface";
import {
  decryptValue,
  encryptValue,
  isEncrypted,
} from "@/security/data-crypto";

/** How session data sits in MongoDB: one encrypted blob. */
export interface IStoredSessionData {
  enc: string;
}

export interface ISession {
  key: string;
  data: IStoredSessionData | SessionData;
}

export const encodeSessionData = (data: SessionData): IStoredSessionData => ({
  enc: encryptValue(data),
});

/** Reads encrypted sessions and legacy plain ones alike. */
export const decodeSessionData = (
  data: ISession["data"] | null | undefined,
): SessionData => {
  if (!data) {
    return {};
  }

  const stored = (data as Partial<IStoredSessionData>).enc;

  if (isEncrypted(stored)) {
    return decryptValue<SessionData>(stored) ?? {};
  }

  return data as SessionData;
};
