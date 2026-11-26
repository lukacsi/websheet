import type { Character, CharacterClass, Class, ClassFeature, SpellSlots } from '@/types';
import { classRowKey } from './multiclass';
import { analyzeMulticlassForSheet } from './multiclass-sheet-analysis';

export function editClassRows(character: Character, rows: CharacterClass[]): Pick<Character, 'classes' | 'level' | 'proficiencyBonus'> {
  const classes = rows.map((row) => ({ ...row, rowId: classRowKey(row) }));
  if (classes.length === 0) return { classes, level: character.level, proficiencyBonus: character.proficiencyBonus };
  const result = analyzeMulticlassForSheet({ ...character, classes }, { classes: [] });
  switch (result.status) {
    case 'valid': return { classes, level: result.analysis.totalLevel, proficiencyBonus: result.analysis.proficiencyBonus };
    case 'invalid': return { classes, level: character.level, proficiencyBonus: character.proficiencyBonus };
  }
}

export function replaceClass(row: CharacterClass, cls: Class): CharacterClass {
  return { ...row, rowId: classRowKey(row), classId: cls.id ?? '', className: cls.name, classSource: cls.source,
    edition: cls.edition, subclassId: undefined, subclassName: undefined };
}

export function restSpellSlots(slots: SpellSlots, rest: 'short' | 'long'): SpellSlots {
  return { ...slots,
    used: rest === 'long' ? slots.used.map(() => 0) : slots.used,
    ...(slots.pact ? { pact: { ...slots.pact, used: 0 } } : {}),
    ...(slots.pactPools ? { pactPools: slots.pactPools.map((pool) => ({ ...pool, used: 0 })) } : {}),
  };
}

export function setSharedSlot(slots: SpellSlots, index: number, field: 'max' | 'used', value: number): SpellSlots {
  const values = Array.from({ length: Math.max(9, slots[field].length) }, (_, i) => slots[field][i] ?? 0);
  values[index] = value;
  return { ...slots, [field]: values,
    ...(field === 'max' ? { manual: { ...slots.manual, max: values }, calculated: { ...slots.calculated, mode: 'manual' as const } } : {}),
  };
}

export function selectedOptionalFeatures(choices: Record<string, string[]>): string[] {
  return choices['multiclass:optional-features'] ?? [];
}

export function isAdvisoryClassFeature(feature: ClassFeature): boolean {
  // The legacy catalogue omits variant flags; supplemental base features require consent too.
  return feature.isClassFeatureVariant === true || (!feature.isSubclassFeature && feature.source !== feature.classSource);
}
