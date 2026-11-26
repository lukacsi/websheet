import type { CharacterClass, CharacterSpell } from '@/types';
import { classRowKey } from './validation';

/** Stable origin key for spells owned by a class row. Undefined row identity stays manual. */
export function spellClassKey(row: CharacterClass): string {
  return classRowKey(row);
}

/** Returns a copy with the class origin assigned; legacy source/custom payload are untouched. */
export function assignSpellOrigin(
  spell: CharacterSpell,
  row: CharacterClass,
): CharacterSpell {
  return { ...spell, classKey: spellClassKey(row) };
}
