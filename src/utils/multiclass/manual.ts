import type { SpellSlots } from '@/types';

export interface ManualSpellOverrides {
  sharedMax?: number[];
  pact?: { max: number; level: number };
}

function validSlotArray(raw: unknown): number[] | null {
  if (!Array.isArray(raw)) return null;
  return raw.every((value) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0)
    ? [...(raw as number[])]
    : null;
}

export function readManualSpellOverrides(slots?: SpellSlots): ManualSpellOverrides {
  const overrides: ManualSpellOverrides = {};
  const shared = validSlotArray(slots?.manual?.max);
  if (shared) overrides.sharedMax = shared;
  const pact = slots?.manual?.pact;
  if (
    pact &&
    typeof pact.max === 'number' &&
    Number.isSafeInteger(pact.max) &&
    pact.max >= 0 &&
    typeof pact.level === 'number' &&
    Number.isSafeInteger(pact.level) &&
    pact.level >= 1 &&
    pact.level <= 5
  ) {
    overrides.pact = { max: pact.max, level: pact.level };
  }
  return overrides;
}
