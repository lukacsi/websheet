import {
  abilityModifier,
  type AbilityScores,
  type CharacterClass,
  type ClassFeature,
} from '../../types';
import type { AcSuggestion, DefenseClassChoice } from './types';
import { classRowKey, uniqueWarnings } from './validation';

function defenseFor(className: string): Pick<DefenseClassChoice, 'ability' | 'allowsShield'> | null {
  const normalized = className.trim().toLowerCase();
  if (normalized === 'barbarian') return { ability: 'con', allowsShield: true };
  if (normalized === 'monk') return { ability: 'wis', allowsShield: false };
  return null;
}

function hasDefenseFeature(
  features: ClassFeature[],
  className: string,
  level: number,
): boolean {
  return features.some(
    (feature) =>
      !feature.isSubclassFeature &&
      feature.className === className &&
      feature.level <= level &&
      feature.name.trim().toLowerCase() === 'unarmored defense',
  );
}

export function resolveUnarmoredDefense(
  rows: CharacterClass[],
  options: { features?: ClassFeature[]; requireFeature?: boolean } = {},
): DefenseClassChoice | null {
  for (const row of rows) {
    const defense = defenseFor(row.className);
    if (!defense) continue;
    if (
      options.requireFeature &&
      options.features &&
      !hasDefenseFeature(options.features, row.className, row.level)
    ) {
      continue;
    }
    return {
      rowId: classRowKey(row),
      className: row.className,
      ability: defense.ability,
      allowsShield: defense.allowsShield,
    };
  }
  return null;
}

export function suggestUnarmoredAc(input: {
  abilities: AbilityScores;
  manualAc?: number;
  defense?: DefenseClassChoice | null;
  shield?: boolean;
}): AcSuggestion {
  const warnings: string[] = [];
  if (input.manualAc !== undefined && Number.isFinite(input.manualAc)) {
    warnings.push('Manual AC is preserved; Unarmored Defense is only a suggestion.');
    return {
      ac: input.manualAc,
      source: 'manual',
      defense: input.defense ?? undefined,
      warnings,
    };
  }

  const dex = abilityModifier(input.abilities.dex);
  const defense = input.defense ?? null;
  let ac = 10 + dex;
  if (defense) {
    ac += abilityModifier(input.abilities[defense.ability]);
    if (input.shield) {
      if (defense.allowsShield) {
        ac += 2;
      } else {
        warnings.push(
          `${defense.className} Unarmored Defense does not allow a shield; shield bonus was not applied.`,
        );
      }
    }
    return { ac, source: 'unarmored', defense, warnings: uniqueWarnings(warnings) };
  }

  if (input.shield) ac += 2;
  warnings.push('No Unarmored Defense source was selected; only DEX is applied.');
  return { ac, source: 'none', warnings: uniqueWarnings(warnings) };
}
