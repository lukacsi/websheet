import type { AbilityScores, AbilityKey } from './ability';
import type { CasterProgression, MulticlassRequirement } from './class';
import type { Edition, Condition, Skill, Speed } from './common';
import type { CustomSpellPayload } from './spell';

export interface SessionLogEntry {
  id: string;
  text: string;
  timestamp: string; // ISO date
}

export type MindMapNodeType = 'note' | 'npc' | 'quest' | 'location' | 'loot' | 'session';

export interface MindMapNode {
  id: string;
  text: string;         // display text when no linked entry, or fallback
  type: MindMapNodeType;
  children: MindMapNode[];
  collapsed?: boolean;
  linkedEntryId?: string; // reference to NoteEntry in the pool (authoritative source of name/type)
  // Deprecated / migration
  checked?: boolean;
  timestamp?: string;
  detail?: string;
}

export type NoteEntryType = 'npc' | 'quest' | 'location' | 'loot' | 'note' | 'session';

/** Relationship between entries.
 *  Reserved kind 'contains' is used by the outline view to render hierarchy.
 *  All other kinds are semantic (ally, enemy, visited, etc.).
 */
export interface EntryLink {
  targetId: string;
  kind?: string;
}

export interface NoteEntry {
  id: string;
  type: NoteEntryType;
  name: string;
  aliases?: string[];
  detail: string;
  tags?: string[];
  imageUrl?: string;
  /** Outgoing edges — hierarchy + semantic relationships. Order of 'contains' links = outline child order. */
  links?: EntryLink[];
  fields?: Record<string, string>;
  checked?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CharacterNotes {
  entries: NoteEntry[];   // unified pool — all notes, NPCs, quests, locations, loot, session logs. Hierarchy via links[] with kind='contains'.
  general: string;        // pinned scratchpad for character-level freeform thoughts
  // Legacy fields — normalize() drains them into entries[]
  mindmap?: MindMapNode[];
  session?: SessionLogEntry[];
  npcs?: NoteEntry[] | string;
  quests?: NoteEntry[] | string;
  loot?: NoteEntry[] | string;
  locations?: NoteEntry[] | string;
}

export type CastingProgression = Exclude<CasterProgression, null>;

/** Additive own-level casting override for an unknown/homebrew subclass. */
export interface CharacterClassSpellOverride {
  casterProgression: CastingProgression;
  castingAbility?: AbilityKey;
  /** Own-level slot table, index 0 = class level 1. */
  spellSlotProgression?: number[][];
  cantripProgression?: number[];
  preparedSpellsProgression?: number[];
}

export interface CharacterClassOverrides {
  castingAbility?: AbilityKey;
  edition?: Edition;
  hitDie?: number;
  spellcasting?: CharacterClassSpellOverride;
  /** Manual Pact Magic profile for an unknown/custom Pact class. */
  pact?: { slots: number; slotLevel: number };
  requirements?: MulticlassRequirement;
  spellSaveDc?: number;
  spellAttackBonus?: number;
}

export interface CharacterClass {
  classId: string;
  className: string;
  /** PB `classes.source`; optional on legacy rows. */
  classSource?: string;
  subclassId?: string;
  subclassName?: string;
  level: number;
  /** Effective rules edition for this row; falls back to the catalog record. */
  edition?: Edition;
  /** Stable per-row identity used for spell origins and hit-dice pools. */
  rowId?: string;
  overrides?: CharacterClassOverrides;
}

/** One Pact Magic pool. Pools are never summed into shared Spellcasting slots. */
export interface PactSlotState {
  max: number;
  used: number;
  /** Pact slot level 1-5; Mystic Arcanum is not a Pact slot. */
  level: number;
  /** Stable CharacterClass row identity for multi-Pact characters. */
  classKey?: string;
  /** Provenance inside the existing spellSlots JSON; derived pools need a live class row. */
  origin?: 'derived' | 'manual' | 'legacy';
}

/** Additive calculation metadata stored inside the existing spellSlots JSON field. */
export interface SpellSlotCalculation {
  mode: 'calculated' | 'manual';
  casterLevel?: number;
  source?: 'class-table' | 'multiclass-table' | 'subclass-third' | 'none';
  calculatedMax?: number[];
  warnings?: string[];
}

export interface SpellSlots {
  /** Slots per spell level: index 0 = 1st level */
  max: number[];
  used: number[];
  /** Explicit manual override; authoritative whenever `max` is present. */
  manual?: { max?: number[]; pact?: { max?: number; level?: number } };
  calculated?: SpellSlotCalculation;
  /** Convenience mirror of pactPools[0] for single-Warlock UIs. */
  pact?: PactSlotState;
  /** One pool per Pact class; distinct pools are never combined. */
  pactPools?: PactSlotState[];
}

export interface HitDice {
  die: number; // e.g. 10 for d10
  total: number;
  used: number;
  /** Optional per-class ownership; legacy aggregate pools omit it. */
  classKey?: string;
}

export interface Currency {
  cp: number;
  sp: number;
  ep: number;
  gp: number;
  pp: number;
}

export interface CharacterItem {
  itemId: string;
  name: string;
  quantity: number;
  equipped: boolean;
  attuned: boolean;
}

export interface CharacterSpell {
  spellId: string;
  name: string;
  prepared: boolean;
  alwaysPrepared?: boolean;
  /** Origin of the spell: 'class', 'subclass', 'race', 'item', or undefined for manual */
  source?: string;
  /** Additive multiclass origin (CharacterClass rowId). Undefined stays unassigned. */
  classKey?: string;
  /** Inline custom/homebrew spell data; multiclass helpers never rewrite it. */
  custom?: CustomSpellPayload;
}

export interface DeathSaves {
  successes: number;
  failures: number;
}

export interface PlayPin {
  playId?: string;
  playPinned?: boolean;
  playPinOrder?: number;
}

export interface TrackedResource extends PlayPin {
  name: string;
  max: number;
  used: number;
  resetsOn: 'short' | 'long' | 'dawn' | 'never';
}

export interface CharacterFeat {
  featId: string;   // PB record ID, empty string for homebrew
  name: string;
  description?: string; // homebrew feat description
  source?: string;  // 'background' | undefined (manual)
}

export interface CharacterAttack extends PlayPin {
  name: string;
  attackBonus: string;   // e.g. "+5"
  damage: string;        // e.g. "1d8+3 slashing"
  itemId?: string;       // optional link to inventory weapon
}

export interface CharacterAppearance {
  age: string;
  height: string;
  weight: string;
  eyes: string;
  skin: string;
  hair: string;
}

export interface Character {
  id?: string;
  name: string;
  passphraseHash?: string;
  edition: Edition;
  playerName?: string;

  // Core identity
  raceId: string;
  raceName: string;
  subraceId?: string;
  subraceName?: string;
  backgroundId: string;
  backgroundName: string;
  classes: CharacterClass[];
  alignment?: string;

  // Ability scores
  abilities: AbilityScores;

  // Combat
  hp: number;
  maxHp: number;
  tempHp: number;
  ac: number;
  speed: Speed;
  initiative: number;
  proficiencyBonus: number;
  deathSaves: DeathSaves;
  hitDice: HitDice[];
  conditions: Condition[];
  exhaustionLevel: number;

  // Proficiencies
  savingThrowProficiencies: AbilityKey[];
  skillProficiencies: Skill[];
  skillExpertise: Skill[];
  armorProficiencies: string[];
  weaponProficiencies: string[];
  toolProficiencies: string[];
  languages: string[];

  // Spells
  spellcastingAbility?: AbilityKey;
  spellSlots: SpellSlots;
  spells: CharacterSpell[];

  // Inventory
  items: CharacterItem[];
  currency: Currency;
  attunementSlots: number;

  // Attacks
  attacks: CharacterAttack[];

  // Action economy (per-turn tracking)
  actionUsed: boolean;
  bonusActionUsed: boolean;
  reactionUsed: boolean;
  movementUsed: number;

  // Combat quick-reference pins (feature/spell IDs the player wants on combat tab)
  pinnedCombatFeatures: string[];
  pinnedCombatSpells: string[];

  // Features & resources
  featureIds: string[];
  featureChoices: Record<string, string[]>;
  feats: CharacterFeat[];
  resources: TrackedResource[];

  // Personality (Page 2)
  personalityTraits: string;
  ideals: string;
  bonds: string;
  flaws: string;

  // Appearance (Page 2)
  appearance: CharacterAppearance;
  backstory: string;
  alliesAndOrganizations: string;
  additionalFeaturesAndTraits: string;

  // Meta
  level: number; // total level across all classes
  xp?: number;
  inspiration: boolean;
  notes: CharacterNotes;
  portraitUrl?: string;

  createdAt?: string;
  updatedAt?: string;
}

/** Derived stats computed from character data */
export interface DerivedStats {
  abilityModifiers: Record<AbilityKey, number>;
  savingThrows: Record<AbilityKey, number>;
  skills: Record<Skill, number>;
  passivePerception: number;
  spellSaveDc?: number;
  spellAttackBonus?: number;
  carryCapacity: number;
  encumbrance: number;
}
