export type AbilityKey = 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha';

const ABILITY_KEYS: ReadonlySet<string> = new Set(['str', 'dex', 'con', 'int', 'wis', 'cha']);

export function isAbilityKey(value: unknown): value is AbilityKey {
  return typeof value === 'string' && ABILITY_KEYS.has(value);
}

export type AbilityScores = Record<AbilityKey, number>;

export const ABILITY_NAMES: Record<AbilityKey, string> = {
  str: 'Strength',
  dex: 'Dexterity',
  con: 'Constitution',
  int: 'Intelligence',
  wis: 'Wisdom',
  cha: 'Charisma',
};

export function abilityModifier(score: number): number {
  return Math.floor((score - 10) / 2);
}
