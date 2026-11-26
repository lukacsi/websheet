import type { CastingProgression } from '../../types';
import type {
  ClassSpellProfile,
  ClassTotals,
  CasterLevelContribution,
  MulticlassSpellcastingResult,
  ResolvedClassRow,
  SharedSpellSlots,
} from './types';
import { computePactPools } from './pact';
import { uniqueWarnings } from './validation';
import { MULTICLASS_SLOTS, proficiencyBonusForTotal } from './tables';

function contribution(profile: ClassSpellProfile, progression: CastingProgression): CasterLevelContribution {
  const method =
    progression === 'full'
      ? 'full'
      : progression === '1/2'
        ? 'half-floor'
        : progression === 'artificer'
          ? 'half-round-up'
          : 'third-floor';
  const casterLevels =
    progression === 'full'
      ? profile.classLevel
      : progression === '1/2' || progression === '1/3'
        ? Math.floor(profile.classLevel / (progression === '1/2' ? 2 : 3))
        : Math.ceil(profile.classLevel / 2);
  return {
    rowId: profile.rowId,
    className: profile.className,
    progression,
    classLevel: profile.classLevel,
    casterLevels,
    method,
  };
}

export function computeClassTotals(
  rows: ResolvedClassRow[],
  characterLevel?: number,
): ClassTotals {
  const totalLevel = rows.reduce((sum, row) => sum + row.level, 0);
  const warnings = rows.flatMap((row) => row.warnings);
  if (totalLevel > 20) {
    warnings.push(
      `Total class levels (${totalLevel}) exceed 20; manual support required and no automatic normalization is applied.`,
    );
  }
  if (characterLevel !== undefined && characterLevel !== totalLevel) {
    warnings.push(
      `Character level ${characterLevel} differs from class-level total ${totalLevel}; no normalization applied.`,
    );
  }
  return {
    totalLevel,
    proficiencyBonus: proficiencyBonusForTotal(totalLevel),
    rows,
    warnings: uniqueWarnings(warnings),
    requiresManualSupport: totalLevel > 20,
  };
}

export function computeSpellcasting(
  rows: ResolvedClassRow[],
  profiles: ClassSpellProfile[],
  totals: ClassTotals,
): MulticlassSpellcastingResult {
  const castingProfiles = profiles.filter(
    (profile) =>
      profile.progression !== null &&
      profile.progression !== 'pact' &&
      profile.castingActive,
  );
  const contributions = castingProfiles.map((profile) =>
    contribution(profile, profile.progression!),
  );
  const pactPools = computePactPools(rows, profiles);
  const warnings = uniqueWarnings([
    ...totals.warnings,
    ...profiles.flatMap((profile) => profile.warnings),
    ...pactPools.flatMap((pool) => pool.warnings),
  ]);

  let shared: SharedSpellSlots;
  if (castingProfiles.length === 0) {
    shared = {
      mode: 'none',
      casterLevel: 0,
      max: [],
      totalSlots: 0,
      source: 'none',
      contributions,
      warnings: [],
    };
  } else if (castingProfiles.length === 1) {
    const profile = castingProfiles[0];
    const casterLevel =
      profile.progression === '1/3'
        ? Math.ceil(profile.classLevel / 3)
        : profile.classLevel;
    shared = {
      mode: 'single-class-table',
      casterLevel,
      max: profile.ownSpellSlots,
      totalSlots: profile.ownSpellSlots.reduce((sum, count) => sum + count, 0),
      source: profile.progression === '1/3' ? 'subclass-third' : 'class-table',
      sourceRowId: profile.rowId,
      contributions,
      warnings: [],
    };
  } else {
    const casterLevel = contributions.reduce((sum, item) => sum + item.casterLevels, 0);
    const tableLevel = Math.min(Math.max(casterLevel, 1), 20);
    if (casterLevel > 20) {
      warnings.push(`Combined caster level ${casterLevel} exceeds 20; table lookup clamped to 20.`);
    }
    const max = casterLevel < 1 ? [] : [...MULTICLASS_SLOTS[tableLevel - 1]];
    shared = {
      mode: 'multiclass-table',
      casterLevel,
      max,
      totalSlots: max.reduce((sum, count) => sum + count, 0),
      source: 'multiclass-table',
      contributions,
      warnings: casterLevel > 20
        ? [`Combined caster level ${casterLevel} exceeds 20; table lookup clamped to 20.`]
        : [],
    };
  }

  return {
    spellcastingClasses: castingProfiles,
    nonCastingClasses: profiles
      .filter((profile) => profile.progression === null || !profile.castingActive)
      .map((profile) => ({
        rowId: profile.rowId,
        className: profile.className,
        classLevel: profile.classLevel,
        reason: profile.progression === null ? 'no-progression' : 'not-yet-gained',
      })),
    shared,
    pactPools,
    totalLevel: totals.totalLevel,
    proficiencyBonus: totals.proficiencyBonus,
    warnings,
  };
}
