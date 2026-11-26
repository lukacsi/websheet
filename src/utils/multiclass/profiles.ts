import { abilityModifier, type AbilityKey, type CastingProgression } from '../../types';
import type { ClassSpellProfile, ResolvedClassRow } from './types';
import { parsePactTable } from './pact';
import { uniqueWarnings } from './validation';
import { MULTICLASS_SLOTS, proficiencyBonusForTotal } from './tables';
import { castingUnlockLevel, firstValidAbilityKey, resolveCasting } from './casting';

function trimSlots(row: number[]): number[] {
  let last = row.length;
  while (last > 0 && (row[last - 1] ?? 0) <= 0) last--;
  return row.slice(0, last);
}

function readTableRow(
  table: number[][] | undefined,
  level: number,
  warnings: string[],
  label: string,
): number[] | null {
  if (!table || !Array.isArray(table)) return null;
  const rawRow = table[level - 1];
  if (!Array.isArray(rawRow)) {
    warnings.push(`${label} has no slot row for class level ${level}.`);
    return null;
  }
  const row = rawRow.map((cell) => {
    if (typeof cell !== 'number' || !Number.isSafeInteger(cell) || cell < 0) {
      warnings.push(`${label} has an invalid slot cell at class level ${level}.`);
      return 0;
    }
    return cell;
  });
  return trimSlots(row);
}

function derivedSlots(level: number, progression: CastingProgression, warnings: string[], label: string): number[] {
  const casterLevel =
    progression === 'full'
      ? level
      : progression === 'artificer'
        ? Math.ceil(level / 2)
        : Math.ceil(level / 3);
  if (casterLevel > 20) {
    warnings.push(`${label} caster level ${casterLevel} exceeds 20; table lookup clamped to 20.`);
  }
  if (casterLevel < 1) return [];
  return [...MULTICLASS_SLOTS[Math.min(casterLevel, 20) - 1]];
}

function numberAt(values: number[] | undefined, level: number): number | undefined {
  if (!values) return undefined;
  const value = values[level - 1];
  return typeof value === 'number' && Number.isSafeInteger(value) ? value : undefined;
}

function ownSlots(
  resolved: ResolvedClassRow,
  progression: CastingProgression | null,
  warnings: string[],
): number[] {
  if (!progression || progression === 'pact') return [];
  const overrideTable = resolved.row.overrides?.spellcasting?.spellSlotProgression;
  const fromTable = readTableRow(
    overrideTable ?? resolved.classDef?.spellSlotProgression,
    resolved.level,
    warnings,
    `${resolved.className} spell table`,
  );
  if (fromTable) return fromTable;
  if (progression === '1/2') {
    warnings.push(
      `${resolved.className} has no classic half-caster slot table; no slots are fabricated.`,
    );
    return [];
  }
  return derivedSlots(resolved.level, progression, warnings, resolved.className);
}

function maxSpellLevel(slots: number[]): number {
  let max = 0;
  slots.forEach((count, index) => {
    if (count > 0) max = index + 1;
  });
  return max;
}

function manualPactLevel(resolved: ResolvedClassRow): number | undefined {
  const pact = resolved.row.overrides?.pact;
  if (!pact) return undefined;
  return Number.isSafeInteger(pact.slotLevel) && pact.slotLevel >= 1 && pact.slotLevel <= 5
    ? pact.slotLevel
    : undefined;
}

function pactSpellLevel(resolved: ResolvedClassRow): number {
  const manual = manualPactLevel(resolved);
  if (manual !== undefined) return manual;
  const table = resolved.classDef ? parsePactTable(resolved.classDef) : null;
  if (!table) return 0;
  const level = table.slotLevelByLevel[resolved.level - 1];
  return level !== undefined && level >= 1 && level <= 5 ? level : 0;
}

export function computeClassProfiles(
  rows: ResolvedClassRow[],
  totalLevel: number,
  abilities?: Record<AbilityKey, number>,
): ClassSpellProfile[] {
  const prof = proficiencyBonusForTotal(totalLevel);
  return rows.map((resolved) => {
    const casting = resolveCasting(resolved);
    const unlockLevel = castingUnlockLevel(resolved, casting);
    const castingActive = casting.progression !== null && resolved.level >= unlockLevel;
    const warnings = [...resolved.warnings, ...casting.warnings];
    const slots = ownSlots(resolved, casting.progression, warnings);
    const override = resolved.row.overrides?.spellcasting;
    const hitDie = resolved.row.overrides?.hitDie ?? resolved.classDef?.hitDie ?? 0;
    if (![4, 6, 8, 10, 12].includes(hitDie)) {
      warnings.push(`Unknown hit die ${hitDie} for ${resolved.className}.`);
    }
    const castingAbility = firstValidAbilityKey(
      resolved.row.overrides?.castingAbility,
      casting.castingAbility,
    );
    const abilityScore = castingAbility ? abilities?.[castingAbility] : undefined;
    const manualDc = resolved.row.overrides?.spellSaveDc;
    const manualAttack = resolved.row.overrides?.spellAttackBonus;
    let spellSaveDc: number | undefined;
    let spellAttackBonus: number | undefined;
    let dcSource: ClassSpellProfile['dcSource'] = 'unavailable';

    if (manualDc !== undefined || manualAttack !== undefined) {
      spellSaveDc =
        manualDc ??
        (abilityScore !== undefined && castingAbility
          ? 8 + prof + abilityModifier(abilityScore)
          : undefined);
      spellAttackBonus =
        manualAttack ??
        (abilityScore !== undefined && castingAbility
          ? prof + abilityModifier(abilityScore)
          : undefined);
      dcSource = 'manual';
    } else if (castingAbility && abilityScore !== undefined) {
      spellSaveDc = 8 + prof + abilityModifier(abilityScore);
      spellAttackBonus = prof + abilityModifier(abilityScore);
      dcSource = 'calculated';
    } else if (castingAbility) {
      warnings.push(`Ability scores are unavailable for ${resolved.className} spell profile.`);
    }

    const cantrips =
      numberAt(override?.cantripProgression, resolved.level) ??
      numberAt(resolved.classDef?.cantripProgression, resolved.level);
    const prepared =
      numberAt(override?.preparedSpellsProgression, resolved.level) ??
      numberAt(resolved.classDef?.preparedSpellsProgression, resolved.level);
    const learnable =
      casting.progression === 'pact' ? pactSpellLevel(resolved) : maxSpellLevel(slots);

    return {
      rowId: resolved.rowId,
      classId: resolved.classId,
      className: resolved.className,
      classSource: resolved.classSource,
      edition: resolved.edition,
      classLevel: resolved.level,
      hitDie,
      progression: casting.progression,
      progressionSource: casting.source,
      castingActive,
      castingUnlockLevel: unlockLevel,
      castingAbility,
      ownSpellSlots: slots,
      maxLearnableSpellLevel: learnable,
      cantripsKnown: cantrips,
      preparedSpells: prepared,
      proficiencyBonus: prof,
      spellSaveDc,
      spellAttackBonus,
      dcSource,
      warnings: uniqueWarnings(warnings),
    };
  });
}
