/**
 * One-time, explicit migration of the shared ledger header from the original
 * Qwen-only policy to the combined Qwen + DeepSeek evaluation policy.
 *
 * Only the header digest and updatedAt change. Every historical reservation,
 * the blocked state, and createdAt are preserved byte-for-byte. A private
 * backup and a durable receipt are fsynced before the atomic header rewrite;
 * any lock, digest, corruption, or persistence problem fails closed.
 */

import { createHash, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import {
  COMBINED_POLICY,
  MONTHLY_CAP_MICROS,
  ORIGINAL_QWEN_POLICY,
  ORIGINAL_QWEN_POLICY_DIGEST,
  RESERVATION_MICROS,
  ledgerPolicyDigest,
} from './config';
import {
  acquireLedgerLock,
  readLedgerFileWithRaw,
  replacePrivateFile,
  writeLedgerAtomic,
  writePrivateFile,
} from './ledger-fs';
import { LedgerError, ledgerTotals, type Ledger } from './ledger-schema';

export const MIGRATION_RECEIPT_FILE = 'ledger-migration-receipt.json';
export const LEDGER_BACKUP_PREFIX = 'ledger.pre-combined-policy.';

export interface MigrateLedgerOptions {
  dir: string;
  now?: () => Date;
}

export interface MigrateLedgerResult {
  status: 'migrated' | 'already_migrated';
  fromPolicyDigest: string;
  toPolicyDigest: string;
  reservationCount: number;
  reservedMicros: number;
  settledMicros: number;
  backupFile: string | null;
}

export async function migrateLedgerToCombinedPolicy(
  options: MigrateLedgerOptions,
): Promise<MigrateLedgerResult> {
  const now = options.now ?? (() => new Date());
  const targetDigest = ledgerPolicyDigest();
  if (!readLedgerFileWithRaw(options.dir)) {
    throw new LedgerError('migration_no_ledger', 'No AI accounting ledger exists to migrate');
  }
  const release = await acquireLedgerLock(options.dir, now());
  try {
    const read = readLedgerFileWithRaw(options.dir);
    if (!read) {
      throw new LedgerError('migration_no_ledger', 'No AI accounting ledger exists to migrate');
    }
    const current = read.ledger;
    const summary = ledgerTotals(current);
    if (current.policyDigest === targetDigest) {
      return {
        status: 'already_migrated',
        fromPolicyDigest: ORIGINAL_QWEN_POLICY_DIGEST,
        toPolicyDigest: targetDigest,
        ...summary,
        backupFile: null,
      };
    }
    if (current.policyDigest !== ORIGINAL_QWEN_POLICY_DIGEST) {
      throw new LedgerError(
        'migration_policy_mismatch',
        'AI accounting ledger was not written by the original Qwen policy; refusing to migrate',
      );
    }
    if (existsSync(path.join(options.dir, MIGRATION_RECEIPT_FILE))) {
      throw new LedgerError(
        'migration_incomplete',
        'A migration receipt exists but the ledger header is unchanged; recover it explicitly',
      );
    }

    const timestamp = now().toISOString();
    const backupFile = `${LEDGER_BACKUP_PREFIX}${timestamp.replace(/[:.]/g, '-')}.${randomBytes(4).toString('hex')}.json`;
    writePrivateFile(options.dir, backupFile, read.raw);

    const receipt = {
      version: 1,
      phase: 'prepared',
      createdAt: timestamp,
      appliedAt: null as string | null,
      from: { policyDigest: ORIGINAL_QWEN_POLICY_DIGEST, policy: ORIGINAL_QWEN_POLICY },
      to: {
        policyDigest: targetDigest,
        policy: COMBINED_POLICY,
        capMicros: MONTHLY_CAP_MICROS,
        reservationMicros: RESERVATION_MICROS,
      },
      backup: {
        file: backupFile,
        sha256: createHash('sha256').update(read.raw).digest('hex'),
        bytes: Buffer.byteLength(read.raw, 'utf8'),
      },
      ledger: summary,
    };
    writePrivateFile(
      options.dir,
      MIGRATION_RECEIPT_FILE,
      `${JSON.stringify(receipt)}\n`,
    );

    const migrated: Ledger = { ...current, policyDigest: targetDigest, updatedAt: timestamp };
    if (
      migrated.createdAt !== current.createdAt ||
      JSON.stringify(migrated.blocked) !== JSON.stringify(current.blocked) ||
      JSON.stringify(migrated.reservations) !== JSON.stringify(current.reservations)
    ) {
      throw new LedgerError('accounting_corrupt', 'Migration would alter preserved ledger history');
    }
    writeLedgerAtomic(options.dir, migrated);

    replacePrivateFile(
      options.dir,
      MIGRATION_RECEIPT_FILE,
      `${JSON.stringify({ ...receipt, phase: 'applied', appliedAt: timestamp })}\n`,
    );
    return {
      status: 'migrated',
      fromPolicyDigest: ORIGINAL_QWEN_POLICY_DIGEST,
      toPolicyDigest: targetDigest,
      ...summary,
      backupFile,
    };
  } finally {
    release();
  }
}
