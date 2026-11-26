import type { HitDice } from '@/types';
import type { ClassHitDicePool, HitDiceSummary, ResolvedClassRow } from './types';
import { uniqueWarnings } from './validation';

const VALID_DICE = new Set([4, 6, 8, 10, 12]);

export function summarizeHitDice(rows: ResolvedClassRow[]): HitDiceSummary {
  const perClass: ClassHitDicePool[] = [];
  const byDie = new Map<number, HitDice>();
  const warnings: string[] = [];

  for (const resolved of rows) {
    const die = resolved.row.overrides?.hitDie ?? resolved.classDef?.hitDie ?? 0;
    if (!VALID_DICE.has(die)) {
      warnings.push(`Unknown hit die ${die} for ${resolved.className}; no pool was fabricated.`);
      continue;
    }
    perClass.push({
      rowId: resolved.rowId,
      classKey: resolved.rowId,
      className: resolved.className,
      die,
      total: resolved.level,
      used: 0,
      warnings: uniqueWarnings(resolved.warnings),
    });
    const aggregate = byDie.get(die) ?? { die, total: 0, used: 0 };
    aggregate.total += resolved.level;
    byDie.set(die, aggregate);
  }

  return {
    perClass,
    byDie: [...byDie.values()],
    warnings: uniqueWarnings([...warnings, ...rows.flatMap((row) => row.warnings)]),
  };
}

/** Apply aggregate by-die pools, preserving used counts per die and dropping stale dies. */
export function applyHitDiceByDie(existing: HitDice[], pools: HitDice[]): HitDice[] {
  return pools.map((pool) => {
    const prior = existing.find((candidate) => candidate.die === pool.die);
    return {
      die: pool.die,
      total: pool.total,
      used: Math.max(0, prior?.used ?? 0),
    };
  });
}

/** Apply per-class pools, preferring classKey matches, then die matches. */
export function applyHitDicePerClass(
  existing: HitDice[],
  pools: ClassHitDicePool[],
): HitDice[] {
  const claimed = new Set<HitDice>();
  return pools.map((pool) => {
    const byKey = existing.find(
      (candidate) => candidate.classKey === pool.classKey && !claimed.has(candidate),
    );
    const byDie = existing.find(
      (candidate) => candidate.die === pool.die && !claimed.has(candidate),
    );
    const prior = byKey ?? byDie;
    if (prior) claimed.add(prior);
    return {
      die: pool.die,
      total: pool.total,
      used: Math.max(0, prior?.used ?? 0),
      classKey: pool.classKey,
    };
  });
}
