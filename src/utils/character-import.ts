import type { Character, CharacterNotes } from '@/types';
import { normalizeNotes } from './notes-migration';

/** PocketBase metadata fields to strip on export */
const PB_FIELDS = ['id', 'collectionId', 'collectionName', 'created', 'updated', 'createdAt', 'updatedAt'];

/** Sensitive fields to strip on export */
const SENSITIVE_FIELDS = ['passphraseHash'];

/**
 * Explicit network payload whitelist. `id`, PB timestamps and PB system fields
 * never travel back on create/update; every Character field (including additive
 * multiclass/notes metadata) is preserved as-is.
 */
export const CHARACTER_PAYLOAD_FIELDS = [
  'name',
  'passphraseHash',
  'edition',
  'playerName',
  'raceId',
  'raceName',
  'subraceId',
  'subraceName',
  'backgroundId',
  'backgroundName',
  'classes',
  'alignment',
  'abilities',
  'hp',
  'maxHp',
  'tempHp',
  'ac',
  'speed',
  'initiative',
  'proficiencyBonus',
  'deathSaves',
  'hitDice',
  'conditions',
  'exhaustionLevel',
  'savingThrowProficiencies',
  'skillProficiencies',
  'skillExpertise',
  'armorProficiencies',
  'weaponProficiencies',
  'toolProficiencies',
  'languages',
  'spellcastingAbility',
  'spellSlots',
  'spells',
  'items',
  'currency',
  'attunementSlots',
  'attacks',
  'actionUsed',
  'bonusActionUsed',
  'reactionUsed',
  'movementUsed',
  'pinnedCombatFeatures',
  'pinnedCombatSpells',
  'featureIds',
  'featureChoices',
  'feats',
  'resources',
  'personalityTraits',
  'ideals',
  'bonds',
  'flaws',
  'appearance',
  'backstory',
  'alliesAndOrganizations',
  'additionalFeaturesAndTraits',
  'level',
  'xp',
  'inspiration',
  'notes',
  'portraitUrl',
] as const satisfies readonly (keyof Character)[];

/** Character → PocketBase payload (stringifies notes for the text column). Use at every createRecord/updateRecord site. */
export function serializeCharacter(char: Character): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  for (const field of CHARACTER_PAYLOAD_FIELDS) {
    const value = char[field];
    if (value !== undefined) payload[field] = value;
  }
  // characters.notes is a PocketBase JSON field (migration 1778523009): send the object.
  payload.notes = structuredClone(char.notes);
  return payload;
}

/** PocketBase record → Character (normalizes notes from string/legacy shapes via normalizeNotes). */
export function deserializeCharacter(raw: Record<string, unknown>): Character {
  const { notes: rawNotes, ...rest } = raw as Partial<Character> & { notes?: unknown };
  const notes: CharacterNotes = normalizeNotes(
    rawNotes as string | CharacterNotes | undefined | null,
  );
  return { ...(rest as Character), notes };
}

/** Export a character as a clean JSON string (strips PB metadata and sensitive fields) */
export function exportCharacter(char: Character): string {
  const stripKeys = [...PB_FIELDS, ...SENSITIVE_FIELDS];
  const clean = Object.fromEntries(
    Object.entries(char).filter(([key]) => !stripKeys.includes(key)),
  );
  return JSON.stringify(clean, null, 2);
}

/** Required fields for a valid character import */
const REQUIRED_FIELDS: (keyof Character)[] = ['name', 'abilities', 'hp', 'maxHp', 'ac', 'level'];

/** Parse and validate imported character JSON. Returns clean Character or throws. */
export function importCharacter(json: string): Character {
  const parsed = JSON.parse(json);
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('Invalid JSON: expected an object');
  }

  for (const field of REQUIRED_FIELDS) {
    if (!(field in parsed)) {
      throw new Error(`Missing required field: ${field}`);
    }
  }

  // Strip PB metadata so it gets a fresh ID on save
  for (const key of PB_FIELDS) {
    delete parsed[key];
  }
  // Remove passphrase hash — imported characters are unprotected
  delete parsed.passphraseHash;

  return deserializeCharacter(parsed);
}

/** Trigger a JSON file download in the browser */
export function downloadJson(content: string, filename: string) {
  const blob = new Blob([content], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
