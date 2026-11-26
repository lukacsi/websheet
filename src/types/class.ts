import type { Edition, Entry, Skill, ProfChoice } from './common';
import type { AbilityKey } from './ability';

export type CasterProgression = 'full' | '1/2' | '1/3' | 'pact' | 'artificer' | null;

/** PocketBase text columns are raw: blank/null/unknown values must be validated at use sites. */
export type CatalogAbilityField = string | null;

/** A class table group as imported from 5e.tools; cells are untrusted JSON. */
export interface ClassTableGroup {
  colLabels?: string[];
  rows?: unknown[][];
}

/** One AND-group of ability minimums (catalog shape, e.g. `{ dex: 13, wis: 13 }`). */
export type AbilityRequirementGroup = Partial<Record<AbilityKey, number>>;

/** Catalog prerequisites may be a flat AND group or explicit OR/AND groups. */
export type MulticlassRequirement =
  | AbilityRequirementGroup
  | { or: AbilityRequirementGroup[] }
  | { and: AbilityRequirementGroup[] };

export interface ClassFeature {
  id?: string;
  name: string;
  source: string;
  className: string;
  classSource: string;
  level: number;
  entries: Entry[];
  isSubclassFeature?: boolean;
  isClassFeatureVariant?: boolean;
  subclassName?: string;
}

export interface SubclassAdditionalSpells {
  /** Variant name (e.g. "Arctic" for Circle of the Land) */
  name?: string;
  /** Spells auto-prepared at each class level (key = class level, value = spell names) */
  prepared?: Record<string, (string | { choose: string })[]>;
  /** Spells known at each class level */
  known?: Record<string, Record<string, (string | { choose: string })[]>>;
}

export interface Subclass {
  id?: string;
  name: string;
  shortName: string;
  source: string;
  className: string;
  classSource: string;
  edition?: Edition;
  features: string[];
  spellcastingAbility?: CatalogAbilityField;
  /** Full additionalSpells array — single entry for most, multiple for variant subclasses */
  additionalSpells?: SubclassAdditionalSpells[];
}

export interface Class {
  id?: string;
  name: string;
  source: string;
  edition?: Edition;
  hitDie: number;
  primaryAbility: AbilityKey[];
  savingThrows: AbilityKey[];
  spellcastingAbility?: AbilityKey | '' | null;
  casterProgression: CasterProgression;
  armorProficiencies: string[];
  weaponProficiencies: string[];
  toolProficiencies: string[];
  toolChoices?: ProfChoice[];
  skillChoices: { from: Skill[]; count: number };
  startingEquipment: Entry[];
  classFeatures: string[];
  subclassTitle: string;
  subclasses: Subclass[];
  multiclassing?: {
    requirements?: MulticlassRequirement;
    proficienciesGained: {
      armor?: string[];
      weapons?: string[];
      tools?: string[];
      toolProficiencies?: unknown;
      skills?: { from: Skill[]; count: number } | unknown[];
    };
  };
  /** Cantrips known per level (index 0 = level 1) */
  cantripProgression?: number[];
  /** Spells prepared per level */
  preparedSpellsProgression?: number[];
  /** Spell slots per level — each row is [1st, 2nd, ..., 9th] */
  spellSlotProgression?: number[][];
  /** 5e.tools class tables; Pact (Warlock) data lives here, not in typed progressions. */
  classTableGroups?: ClassTableGroup[];
}
