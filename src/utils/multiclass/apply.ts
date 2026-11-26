import type { Character, PactSlotState, SpellSlots } from '@/types';
import type {
  MulticlassAnalysis,
  MulticlassApplyOptions,
  MulticlassApplyResult,
} from './types';
import { applyHitDiceByDie, applyHitDicePerClass } from './hit-dice';
import { uniqueWarnings } from './validation';
import { readManualSpellOverrides } from './manual';

function preserveUsed(used: number[] | undefined, max: number[]): number[] {
  const length = Math.max(used?.length ?? 0, max.length);
  return Array.from({ length }, (_, index) => {
    const prior = used?.[index];
    return typeof prior === 'number' && Number.isSafeInteger(prior) && prior > 0 ? prior : 0;
  });
}

function buildPactPools(
  existing: SpellSlots,
  analysis: MulticlassAnalysis,
): PactSlotState[] {
  const manualShared = readManualSpellOverrides(existing);
  const manual = manualShared.pact ?? null;
  return analysis.spellcasting.pactPools.map((pool, index) => {
    const prior =
      existing.pactPools?.find((candidate) => candidate.classKey === pool.classKey) ??
      (index === 0 ? existing.pact : undefined);
    const useManual = manual !== null && index === 0;
    const max = useManual ? manual.max : prior?.origin === 'manual' ? prior.max : pool.slotCount;
    const level = useManual ? manual.level : prior?.origin === 'manual' ? prior.level : pool.slotLevel;
    const used = Math.max(0, prior?.used ?? 0);
    return {
      ...prior,
      max,
      used,
      level,
      classKey: pool.classKey,
      origin: useManual || pool.source === 'manual' || prior?.origin === 'manual' ? 'manual' : 'derived',
    };
  });
}

function collectPactPools(existing: SpellSlots): PactSlotState[] {
  if (existing.pactPools?.length) return existing.pactPools;
  return existing.pact ? [existing.pact] : [];
}

function preserveUnownedPactPools(existing: SpellSlots): {
  pools: PactSlotState[];
  warnings: string[];
} {
  const manual = readManualSpellOverrides(existing).pact;
  const sourcePools = collectPactPools(existing);
  if (sourcePools.length === 0 && manual) {
    sourcePools.push({ max: manual.max, used: 0, level: manual.level });
  }
  const kept: PactSlotState[] = [];
  const removed: string[] = [];
  sourcePools.forEach((pool, index) => {
    const explicitManual = (manual !== undefined && index === 0) || pool.origin === 'manual';
    if (explicitManual) {
      kept.push({ ...pool, origin: 'manual' });
      return;
    }
    if (pool.origin === 'legacy') {
      kept.push(pool);
      return;
    }
    if (pool.origin === 'derived' || pool.classKey) {
      removed.push(pool.classKey ?? `derived#${index}`);
      return;
    }
    kept.push({ ...pool, origin: 'legacy' });
  });
  const warnings: string[] = [];
  if (removed.length > 0) {
    warnings.push(
      `Removed ${removed.length} derived Pact pool(s) without current class ownership: ${removed.join(', ')}.`,
    );
  }
  if (kept.length > 0) {
    warnings.push(
      `Preserved ${kept.length} manual/legacy Pact pool(s) without current class ownership; review them.`,
    );
  }
  return { pools: kept, warnings };
}

/** Explicit apply: only class-derived slots/hit dice are patched, and used/manual data is preserved. */
export function applyMulticlassDerived(
  character: Character,
  analysis: MulticlassAnalysis,
  options: MulticlassApplyOptions = {},
): MulticlassApplyResult {
  const patch: MulticlassApplyResult['patch'] = {};
  const skipped: string[] = [];
  const warnings: string[] = [];

  if (options.hitDice !== false) {
    const existing = character.hitDice ?? [];
    if (analysis.hitDice.perClass.length === 0) {
      warnings.push('No class hit dice could be derived; existing hit dice were preserved.');
    } else if (existing.some((pool) => pool.classKey)) {
      patch.hitDice = applyHitDicePerClass(existing, analysis.hitDice.perClass);
    } else {
      patch.hitDice = applyHitDiceByDie(existing, analysis.hitDice.byDie);
    }
  }

  if (options.spellSlots !== false) {
    if (analysis.requiresManualSupport && !options.force) {
      skipped.push(
        'Spell slots require manual support because total class level exceeds 20; no slots were written.',
      );
      warnings.push(
        'Spell slots require manual support because total class level exceeds 20; rerun with force or edit manual slots.',
      );
    } else {
      const existing = character.spellSlots ?? { max: [], used: [] };
      const manual = readManualSpellOverrides(existing);
      const manualMax = manual.sharedMax ?? null;
      const shared = analysis.spellcasting.shared;
      const hasPact = analysis.spellcasting.pactPools.length > 0;
      const existingPactPools = collectPactPools(existing);
      const needsPactProcessing =
        hasPact || existingPactPools.length > 0 || existing.manual?.pact !== undefined;
      const legacyPreserved = shared.mode === 'none' && existing.max.length > 0;
      let max: number[];
      let used: number[];

      if (manualMax) {
        max = manualMax;
        used = [...existing.used];
        warnings.push('Manual spell slot maximum is authoritative; calculated slots were not applied.');
      } else if (legacyPreserved) {
        max = [...existing.max];
        used = [...existing.used];
        warnings.push('No shared Spellcasting class; existing legacy spell slots were preserved.');
      } else {
        max = [...shared.max];
        used = preserveUsed(existing.used, max);
      }

      if (!manualMax && !legacyPreserved && shared.mode === 'none' && !needsPactProcessing && max.length === 0) {
        skipped.push('No shared spell slots or Pact pools were derived; existing slots were preserved.');
      } else {
        const next: SpellSlots = {
          ...existing,
          max,
          used,
          calculated: {
            ...existing.calculated,
            mode: manualMax ? 'manual' : 'calculated',
            casterLevel: shared.casterLevel,
            source: shared.source,
            calculatedMax: [...shared.max],
            warnings: shared.warnings,
          },
        };
        if (hasPact) {
          const pools = buildPactPools(existing, analysis);
          pools.push(...existingPactPools.filter((pool) =>
            !pools.some((current) => current.classKey === pool.classKey) &&
            (pool.origin === 'manual' || pool.origin === 'legacy' || !pool.classKey)));
          next.pactPools = pools;
          next.pact = pools[0];
        } else {
          const preserved = preserveUnownedPactPools(existing);
          warnings.push(...preserved.warnings);
          if (preserved.pools.length > 0) {
            next.pactPools = preserved.pools;
            next.pact = preserved.pools[0];
          } else {
            delete next.pact;
            delete next.pactPools;
          }
        }
        patch.spellSlots = next;
        warnings.push(...shared.warnings);
        warnings.push(...analysis.spellcasting.pactPools.flatMap((pool) => pool.warnings));
      }
    }
  }

  return {
    patch,
    skipped,
    warnings: uniqueWarnings(warnings),
  };
}
