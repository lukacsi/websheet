/**
 * Ledger filesystem primitives: strict private permissions, fsync, atomic
 * replace, and a never-auto-reclaimed single-writer lock.
 *
 * Any failure to create, lock, fsync, chmod, or replace accounting state fails
 * closed. A stale or unknown lock is never unlinked automatically; an operator
 * must explicitly recover it after confirming no writer is live.
 */

import { randomBytes } from 'node:crypto';
import {
  chmodSync,
  closeSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  emptyLedger,
  LedgerError,
  parseLedgerShape,
  type Ledger,
} from './ledger-schema';

export const LEDGER_FILE = 'ledger.json';
export const LOCK_FILE = 'ledger.lock';
const MAX_LEDGER_BYTES = 2 * 1024 * 1024;
const LOCK_WAIT_ATTEMPTS = 100;
const LOCK_WAIT_MS = 5;

export function ledgerPath(dir: string): string {
  return path.join(dir, LEDGER_FILE);
}

export function lockPath(dir: string): string {
  return path.join(dir, LOCK_FILE);
}

function unlinkIfExists(file: string): void {
  try {
    unlinkSync(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    // A secondary cleanup failure must not mask the primary operation error.
  }
}

function fsyncDir(dir: string): void {
  const fd = openSync(dir, 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function ensurePrivateDir(dir: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
}

function readLedgerRaw(dir: string): { raw: string; ledger: Ledger } | null {
  const file = ledgerPath(dir);
  let raw: string;
  try {
    const stats = statSync(file);
    if (!stats.isFile() || stats.size > MAX_LEDGER_BYTES) {
      throw new LedgerError('accounting_corrupt', 'AI accounting ledger is not a valid ledger file');
    }
    raw = readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    if (error instanceof LedgerError) throw error;
    throw new LedgerError('accounting_unavailable', 'AI accounting ledger could not be read');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new LedgerError('accounting_corrupt', 'AI accounting ledger is corrupt');
  }
  return { raw, ledger: parseLedgerShape(parsed) };
}

export function readLedgerFile(dir: string, policyDigest: string, now: Date): Ledger {
  const read = readLedgerRaw(dir);
  if (!read) return emptyLedger(policyDigest, now);
  if (read.ledger.policyDigest !== policyDigest) {
    throw new LedgerError(
      'accounting_policy_mismatch',
      'AI accounting ledger was written for a different configured provider policy',
    );
  }
  return read.ledger;
}

/** Shape-checked read that leaves the header digest to the caller (migration only). */
export function readLedgerFileWithRaw(dir: string): { raw: string; ledger: Ledger } | null {
  return readLedgerRaw(dir);
}

function writeFilePrivate(dir: string, file: string, payload: string, exclusive: boolean): void {
  let temporary = '';
  try {
    ensurePrivateDir(dir);
    const target = path.join(dir, file);
    if (exclusive) {
      const fd = openSync(target, 'wx', 0o600);
      try {
        writeFileSync(fd, payload);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      chmodSync(target, 0o600);
      fsyncDir(dir);
      return;
    }
    temporary = `${target}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
    const fd = openSync(temporary, 'wx', 0o600);
    try {
      writeFileSync(fd, payload);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temporary, target);
    chmodSync(target, 0o600);
    fsyncDir(dir);
  } catch (error) {
    if (temporary) unlinkIfExists(temporary);
    if (error instanceof LedgerError) throw error;
    throw new LedgerError('accounting_unavailable', 'AI accounting file could not be persisted');
  }
}

/** Create-and-fsync a new private file; an existing file is never replaced. */
export function writePrivateFile(dir: string, file: string, payload: string): void {
  writeFilePrivate(dir, file, payload, true);
}

export function replacePrivateFile(dir: string, file: string, payload: string): void {
  writeFilePrivate(dir, file, payload, false);
}

export function writeLedgerAtomic(dir: string, ledger: Ledger): void {
  replacePrivateFile(dir, LEDGER_FILE, `${JSON.stringify(ledger)}\n`);
}

export async function acquireLedgerLock(dir: string, now: Date): Promise<() => void> {
  try {
    ensurePrivateDir(dir);
  } catch (error) {
    if (error instanceof LedgerError) throw error;
    throw new LedgerError('accounting_unavailable', 'AI accounting lock directory could not be prepared');
  }
  const file = lockPath(dir);
  for (let attempt = 0; attempt < LOCK_WAIT_ATTEMPTS; attempt += 1) {
    let fd: number;
    try {
      fd = openSync(file, 'wx', 0o600);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
        throw new LedgerError('accounting_unavailable', 'AI accounting lock could not be created');
      }
      await delay(LOCK_WAIT_MS);
      continue;
    }
    try {
      writeSync(fd, JSON.stringify({ pid: process.pid, createdAt: now.toISOString() }));
      fsyncSync(fd);
    } catch {
      unlinkIfExists(file);
      throw new LedgerError('accounting_unavailable', 'AI accounting lock could not be persisted');
    } finally {
      closeSync(fd);
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      try {
        unlinkSync(file);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
        // Leave the lock in place; the next AI operation fails closed.
      }
    };
  }
  throw new LedgerError(
    'accounting_locked',
    'AI accounting is locked by another writer; stop all preview BFFs and recover the lock explicitly',
  );
}
