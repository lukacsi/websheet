/**
 * Durable, single-writer, integer-micro-USD budget ledger for the preview app.
 *
 * - One reservation is written and fsynced BEFORE provider dispatch.
 * - Uncertain outcomes keep their reservation forever; there is no refund API.
 * - A known provider usage can settle the reservation conservatively.
 * - Corrupt accounting, permissions failures, or any existing lock fail AI
 *   closed; notes still work. Locks are never auto-reclaimed.
 * - The file lives under `.preview-ai/`, never inside the launcher's `.preview/`.
 */

import { randomUUID } from 'node:crypto';
import { effectiveBudget, ledgerPolicyDigest, type BudgetOverrides } from './config';
import {
  acquireLedgerLock,
  readLedgerFile,
  writeLedgerAtomic,
} from './ledger-fs';
import {
  LedgerError,
  utcMonth,
  type Ledger,
  type LedgerStatus,
  type Reservation,
  type ReservationResult,
  type SettleResult,
} from './ledger-schema';

export {
  LedgerError,
  type LedgerStatus,
  type ReservationResult,
  type SettleResult,
} from './ledger-schema';

export interface BudgetLedgerOptions extends BudgetOverrides {
  dir: string;
  now?: () => Date;
}

export class BudgetLedger {
  private readonly dir: string;
  private readonly capMicros: number;
  private readonly reservationMicros: number;
  private readonly policyDigest: string;
  private readonly now: () => Date;

  constructor(options: BudgetLedgerOptions) {
    const budget = effectiveBudget(options);
    this.dir = options.dir;
    this.capMicros = budget.capMicros;
    this.reservationMicros = budget.reservationMicros;
    this.policyDigest = ledgerPolicyDigest(options);
    this.now = options.now ?? (() => new Date());
  }

  private readLedger(): Ledger {
    return readLedgerFile(this.dir, this.policyDigest, this.now());
  }

  private statusOf(ledger: Ledger): LedgerStatus {
    const month = utcMonth(this.now());
    let spentMicros = 0;
    let reservedMicros = 0;
    let outstandingCount = 0;
    for (const reservation of ledger.reservations) {
      if (reservation.state === 'reserved') {
        reservedMicros += reservation.amountMicros;
        outstandingCount += 1;
      } else if (reservation.month === month) {
        spentMicros += reservation.actualMicros ?? 0;
      }
    }
    return {
      monthUtc: month,
      capMicros: this.capMicros,
      spentMicros,
      reservedMicros,
      remainingMicros: Math.max(0, this.capMicros - spentMicros - reservedMicros),
      reservationMicros: this.reservationMicros,
      blocked: ledger.blocked !== null,
      ...(ledger.blocked ? { blockedReason: ledger.blocked.reason } : {}),
      outstandingCount,
    };
  }

  /** Read-only status; never creates the ledger or its directory. */
  status(): LedgerStatus {
    return this.statusOf(this.readLedger());
  }

  async reserve(jobId: string): Promise<ReservationResult> {
    const release = await acquireLedgerLock(this.dir, this.now());
    try {
      const ledger = this.readLedger();
      const status = this.statusOf(ledger);
      if (ledger.blocked) {
        throw new LedgerError('provider_overrun_blocked', 'AI provider usage exceeded the configured bound');
      }
      if (status.remainingMicros < this.reservationMicros) {
        throw new LedgerError('budget_exhausted', 'AI preview monthly budget is exhausted');
      }
      const timestamp = this.now().toISOString();
      const reservation: Reservation = {
        id: `rsv_${randomUUID()}`,
        jobId,
        month: utcMonth(this.now()),
        amountMicros: this.reservationMicros,
        state: 'reserved',
        actualMicros: null,
        reportedOverrun: false,
        createdAt: timestamp,
        settledAt: null,
      };
      ledger.reservations.push(reservation);
      ledger.updatedAt = timestamp;
      writeLedgerAtomic(this.dir, ledger);
      return {
        reservationId: reservation.id,
        amountMicros: reservation.amountMicros,
        status: this.statusOf(ledger),
      };
    } finally {
      release();
    }
  }

  /**
   * Settle with trusted provider usage. `actualMicros === null` means usage was
   * missing/ambiguous and deliberately keeps the full reservation outstanding.
   */
  async settle(
    reservationId: string,
    actualMicros: number | null,
    reportedOverrun: boolean,
  ): Promise<SettleResult> {
    const release = await acquireLedgerLock(this.dir, this.now());
    try {
      const ledger = this.readLedger();
      const reservation = ledger.reservations.find((item) => item.id === reservationId);
      if (!reservation) {
        throw new LedgerError('accounting_corrupt', 'AI accounting reservation is missing');
      }
      if (reservation.state === 'settled') {
        return { status: this.statusOf(ledger), reportedOverrun: reservation.reportedOverrun };
      }
      if (actualMicros === null) {
        if (!reportedOverrun) {
          return { status: this.statusOf(ledger), reportedOverrun: false };
        }
        // Counts-only usage can prove the configured bound was contradicted
        // without proving the final invoice. Keep the reservation reserved and
        // actual unknown, but persist the blocking flag durably.
        const timestamp = this.now().toISOString();
        reservation.reportedOverrun = true;
        ledger.blocked = { reason: 'provider_reported_overrun', at: timestamp };
        ledger.updatedAt = timestamp;
        writeLedgerAtomic(this.dir, ledger);
        return { status: this.statusOf(ledger), reportedOverrun: true };
      }
      if (!Number.isSafeInteger(actualMicros) || actualMicros < 0) {
        throw new LedgerError('accounting_corrupt', 'AI accounting settlement is invalid');
      }
      const overrun = reportedOverrun || actualMicros > reservation.amountMicros;
      const timestamp = this.now().toISOString();
      reservation.state = 'settled';
      reservation.actualMicros = actualMicros;
      reservation.reportedOverrun = overrun;
      reservation.settledAt = timestamp;
      ledger.updatedAt = timestamp;
      if (overrun) {
        ledger.blocked = { reason: 'provider_reported_overrun', at: timestamp };
      }
      writeLedgerAtomic(this.dir, ledger);
      return { status: this.statusOf(ledger), reportedOverrun: overrun };
    } finally {
      release();
    }
  }
}
