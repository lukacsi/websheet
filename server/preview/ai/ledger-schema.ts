/**
 * Durable ledger shape and deterministic validation. The ledger is private
 * application accounting, not a provider invoice.
 */

import { z } from 'zod';

export const MAX_RESERVATIONS = 10_000;

const reservationSchema = z
  .object({
    id: z.string().min(1).max(64),
    jobId: z.string().min(1).max(64),
    month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
    amountMicros: z.number().int().nonnegative(),
    state: z.enum(['reserved', 'settled']),
    actualMicros: z.number().int().nonnegative().nullable(),
    reportedOverrun: z.boolean(),
    createdAt: z.string().min(1),
    settledAt: z.string().min(1).nullable(),
  })
  .strict();

const ledgerSchema = z
  .object({
    version: z.literal(1),
    policyDigest: z.string().regex(/^[a-f0-9]{64}$/),
    createdAt: z.string().min(1),
    updatedAt: z.string().min(1),
    blocked: z
      .object({
        reason: z.string().min(1).max(80),
        at: z.string().min(1),
      })
      .strict()
      .nullable(),
    reservations: z.array(reservationSchema).max(MAX_RESERVATIONS),
  })
  .strict();

export type Ledger = z.infer<typeof ledgerSchema>;
export type Reservation = z.infer<typeof reservationSchema>;

export class LedgerError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'LedgerError';
    this.code = code;
  }
}

export interface LedgerStatus {
  monthUtc: string;
  capMicros: number;
  spentMicros: number;
  reservedMicros: number;
  remainingMicros: number;
  reservationMicros: number;
  blocked: boolean;
  blockedReason?: string;
  outstandingCount: number;
}

export interface ReservationResult {
  reservationId: string;
  amountMicros: number;
  status: LedgerStatus;
}

export interface SettleResult {
  status: LedgerStatus;
  reportedOverrun: boolean;
}

export function utcMonth(date: Date): string {
  return date.toISOString().slice(0, 7);
}

export interface LedgerTotals {
  reservationCount: number;
  reservedMicros: number;
  settledMicros: number;
}

export function ledgerTotals(ledger: Ledger): LedgerTotals {
  let reservedMicros = 0;
  let settledMicros = 0;
  for (const reservation of ledger.reservations) {
    if (reservation.state === 'reserved') reservedMicros += reservation.amountMicros;
    else settledMicros += reservation.actualMicros ?? 0;
  }
  return { reservationCount: ledger.reservations.length, reservedMicros, settledMicros };
}

export function emptyLedger(policyDigest: string, now: Date): Ledger {
  const timestamp = now.toISOString();
  return {
    version: 1,
    policyDigest,
    createdAt: timestamp,
    updatedAt: timestamp,
    blocked: null,
    reservations: [],
  };
}

export function parseLedger(parsed: unknown, policyDigest: string): Ledger {
  const ledger = parseLedgerShape(parsed);
  if (ledger.policyDigest !== policyDigest) {
    throw new LedgerError(
      'accounting_policy_mismatch',
      'AI accounting ledger was written for a different configured provider policy',
    );
  }
  return ledger;
}

/** Structural validation only; migration must inspect the header digest itself. */
export function parseLedgerShape(parsed: unknown): Ledger {
  const result = ledgerSchema.safeParse(parsed);
  if (!result.success) {
    throw new LedgerError('accounting_corrupt', 'AI accounting ledger is corrupt');
  }
  const ids = new Set<string>();
  for (const reservation of result.data.reservations) {
    if (ids.has(reservation.id)) {
      throw new LedgerError('accounting_corrupt', 'AI accounting ledger has duplicate reservations');
    }
    ids.add(reservation.id);
    const settled = reservation.state === 'settled';
    if (
      settled !== (reservation.actualMicros !== null) ||
      settled !== (reservation.settledAt !== null)
    ) {
      throw new LedgerError('accounting_corrupt', 'AI accounting ledger has an inconsistent reservation');
    }
  }
  return result.data;
}
