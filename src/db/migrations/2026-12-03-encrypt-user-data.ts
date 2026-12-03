import "../../register-aliases";
import { config } from "dotenv";
import {
  mongoDbClient,
  connectToMongo,
  disconnectFromMongo,
} from "@/db/connection";
import {
  assertDataEncryptionConfigured,
  decryptValue,
  encryptValue,
  isEncrypted,
  lookupHash,
} from "@/security/data-crypto";
import { normalizeMerchant } from "@/modules/payment-ingest/payment.parser";

config();

/**
 * Encrypts user data saved before encryption at rest was added:
 * transaction amounts/categories/original money, session data, merchant
 * names and categories of the phone import.
 *
 * Safe to run more than once: encrypted values are skipped. The bot reads
 * both forms, so it can keep running while this runs.
 *
 *   MIGRATION_DRY_RUN=1 node dist/db/migrations/2026-12-03-encrypt-user-data.js
 *   node dist/db/migrations/2026-12-03-encrypt-user-data.js
 *
 * Needs MONGODB_* and DATA_ENCRYPTION_KEY, the same key the bot uses.
 */

const MIGRATION_NAME = "2026-12-03-encrypt-user-data";

interface Stats {
  scanned: number;
  encrypted: number;
  skipped: number;
  failed: number;
}

const newStats = (): Stats => ({
  scanned: 0,
  encrypted: 0,
  skipped: 0,
  failed: 0,
});

/** Encrypts and checks that the value decrypts back to the same thing. */
const encryptChecked = (value: unknown) => {
  const encrypted = encryptValue(value);

  if (JSON.stringify(decryptValue(encrypted)) !== JSON.stringify(value)) {
    throw new Error("Encryption round-trip check failed");
  }

  return encrypted;
};

const needsEncryption = (value: unknown) =>
  value !== undefined && value !== null && !isEncrypted(value);

async function migrateTransactions(dryRun: boolean): Promise<Stats> {
  const stats = newStats();
  const collection = mongoDbClient.collection("transactions");

  for await (const doc of collection.find({})) {
    stats.scanned++;

    try {
      const $set: Record<string, string> = {};

      for (const field of ["amount", "category", "original"] as const) {
        if (needsEncryption(doc[field])) {
          $set[field] = encryptChecked(doc[field]);
        }
      }

      if (!Object.keys($set).length) {
        stats.skipped++;
        continue;
      }

      if (dryRun) {
        console.log(
          `[dry-run] transactions._id=${doc._id}: would encrypt ${Object.keys($set).join(", ")}`,
        );
      } else {
        await collection.updateOne({ _id: doc._id }, { $set });
      }

      stats.encrypted++;
    } catch (error) {
      stats.failed++;
      console.error(
        `Failed on transactions._id=${doc._id}:`,
        (error as Error).message,
      );
    }
  }

  return stats;
}

async function migrateSessions(dryRun: boolean): Promise<Stats> {
  const stats = newStats();
  const collection = mongoDbClient.collection("sessions");

  for await (const doc of collection.find({})) {
    stats.scanned++;

    try {
      const data = doc.data as Record<string, unknown> | undefined;

      if (!data || isEncrypted(data.enc)) {
        stats.skipped++;
        continue;
      }

      const encrypted = { enc: encryptChecked(data) };

      if (dryRun) {
        console.log(
          `[dry-run] sessions._id=${doc._id}: would encrypt ${Object.keys(data).length} fields`,
        );
      } else {
        await collection.updateOne(
          { _id: doc._id, data },
          { $set: { data: encrypted } },
        );
      }

      stats.encrypted++;
    } catch (error) {
      stats.failed++;
      console.error(
        `Failed on sessions._id=${doc._id}:`,
        (error as Error).message,
      );
    }
  }

  return stats;
}

async function migrateMerchantCategories(dryRun: boolean): Promise<Stats> {
  const stats = newStats();
  const collection = mongoDbClient.collection("merchant_categories");

  // The old unique index on the plain merchant name; lookups now use merchantHash.
  const indexes = await collection.indexes().catch(() => []);
  const legacyIndex = indexes.find(
    (index) =>
      index.unique === true &&
      index.key?.key === 1 &&
      index.key?.merchant === 1 &&
      Object.keys(index.key).length === 2,
  );

  if (legacyIndex?.name) {
    if (dryRun) {
      console.log(`[dry-run] would drop index ${legacyIndex.name}`);
    } else {
      await collection.dropIndex(legacyIndex.name);
      console.log(`Dropped index ${legacyIndex.name}`);
    }
  }

  for await (const doc of collection.find({
    merchantHash: { $exists: false },
  })) {
    stats.scanned++;

    try {
      if (typeof doc.merchant !== "string" || isEncrypted(doc.merchant)) {
        stats.skipped++;
        continue;
      }

      const merchantHash = lookupHash(
        `merchant:${normalizeMerchant(doc.merchant)}`,
      );
      const newer = await collection.findOne({ key: doc.key, merchantHash });

      if (dryRun) {
        console.log(
          `[dry-run] merchant_categories._id=${doc._id}: would ${newer ? "remove (newer encrypted entry exists)" : "encrypt"}`,
        );
      } else if (newer) {
        await collection.deleteOne({ _id: doc._id });
      } else {
        await collection.updateOne(
          { _id: doc._id },
          {
            $set: {
              merchantHash,
              merchant: encryptChecked(doc.merchant),
              category: encryptChecked(doc.category),
            },
          },
        );
      }

      stats.encrypted++;
    } catch (error) {
      stats.failed++;
      console.error(
        `Failed on merchant_categories._id=${doc._id}:`,
        (error as Error).message,
      );
    }
  }

  return stats;
}

async function migrateIngestEvents(dryRun: boolean): Promise<Stats> {
  const stats = newStats();
  const collection = mongoDbClient.collection("ingest_events");

  for await (const doc of collection.find({})) {
    stats.scanned++;

    try {
      const $set: Record<string, string> = {};

      if (needsEncryption(doc.merchant)) {
        $set.merchant = encryptChecked(doc.merchant);
      }

      if (needsEncryption(doc.categories)) {
        $set.categories = encryptChecked(doc.categories);
      }

      // Raw fingerprints hold the amount and merchant ("expense:450:EUR:...");
      // hashed ones never contain ":".
      if (
        typeof doc.fingerprint === "string" &&
        doc.fingerprint.includes(":")
      ) {
        $set.fingerprint = lookupHash(doc.fingerprint);
      }

      if (!Object.keys($set).length) {
        stats.skipped++;
        continue;
      }

      if (dryRun) {
        console.log(
          `[dry-run] ingest_events._id=${doc._id}: would update ${Object.keys($set).join(", ")}`,
        );
      } else {
        await collection.updateOne({ _id: doc._id }, { $set });
      }

      stats.encrypted++;
    } catch (error) {
      stats.failed++;
      console.error(
        `Failed on ingest_events._id=${doc._id}:`,
        (error as Error).message,
      );
    }
  }

  return stats;
}

async function main() {
  const dryRun = process.env.MIGRATION_DRY_RUN === "1";
  console.log(`Migration: ${MIGRATION_NAME} (dryRun=${dryRun})`);

  assertDataEncryptionConfigured();

  if (!dryRun) {
    console.log(
      "!! Make sure you have a database backup and a copy of DATA_ENCRYPTION_KEY: without the key the data cannot be read.",
    );
  }

  await connectToMongo();

  try {
    console.log("transactions:", await migrateTransactions(dryRun));
    console.log("sessions:", await migrateSessions(dryRun));
    console.log(
      "merchant_categories:",
      await migrateMerchantCategories(dryRun),
    );
    console.log("ingest_events:", await migrateIngestEvents(dryRun));
  } finally {
    await disconnectFromMongo();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
