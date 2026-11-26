import type {
  AbilityKey,
  AbilityScores,
  CastingProgression,
  Character,
  CharacterClass,
  Class,
  ClassFeature,
  HitDice,
  Skill,
  SpellSlots,
  Subclass,
} from '@/types';

/** Catalog records accepted by the multiclass analysis. IDs are optional for fixtures. */
export interface MulticlassCatalog {
  classes: Class[];
  subclasses?: Subclass[];
  features?: ClassFeature[];
}

/** Minimal character shape; a full `Character` is structurally assignable. */
export interface MulticlassCharacterInput {
  edition?: Character['edition'];
  classes: CharacterClass[];
  abilities?: AbilityScores;
  level?: number;
  spellSlots?: SpellSlots;
  hitDice?: HitDice[];
}

export interface ResolvedClassRow {
  row: CharacterClass;
  rowId: string;
  classDef?: Class;
  subclass?: Subclass;
  className: string;
  classId: string;
  classSource?: string;
  edition: Character['edition'];
  level: number;
  warnings: string[];
}

export interface ClassTotals {
  totalLevel: number;
  proficiencyBonus: number;
  rows: ResolvedClassRow[];
  warnings: string[];
  requiresManualSupport: boolean;
}

export interface ClassSpellProfile {
  rowId: string;
  classId: string;
  className: string;
  classSource?: string;
  edition: Character['edition'];
  classLevel: number;
  hitDie: number;
  progression: CastingProgression | null;
  progressionSource: 'class' | 'subclass' | 'override' | 'none';
  /** False until the class/subclass actually grants Spellcasting at this level. */
  castingActive: boolean;
  castingUnlockLevel: number;
  castingAbility?: AbilityKey;
  ownSpellSlots: number[];
  maxLearnableSpellLevel: number;
  cantripsKnown?: number;
  preparedSpells?: number;
  proficiencyBonus: number;
  spellSaveDc?: number;
  spellAttackBonus?: number;
  dcSource: 'calculated' | 'manual' | 'unavailable';
  warnings: string[];
}

export interface CasterLevelContribution {
  rowId: string;
  className: string;
  progression: CastingProgression;
  classLevel: number;
  casterLevels: number;
  method: 'full' | 'half-floor' | 'half-round-up' | 'third-floor';
}

export interface SharedSpellSlots {
  mode: 'none' | 'single-class-table' | 'multiclass-table';
  casterLevel: number;
  max: number[];
  totalSlots: number;
  source: 'class-table' | 'multiclass-table' | 'subclass-third' | 'none';
  sourceRowId?: string;
  contributions: CasterLevelContribution[];
  warnings: string[];
}

export interface PactPoolResult {
  rowId: string;
  classKey: string;
  classId: string;
  className: string;
  classLevel: number;
  source: 'class-table' | 'manual' | 'unavailable';
  slotCount: number;
  slotLevel: number;
  cantripsKnown?: number;
  knownOrPrepared?: number;
  invocationsKnown?: number;
  warnings: string[];
}

export interface MulticlassSpellcastingResult {
  spellcastingClasses: ClassSpellProfile[];
  /** Explicit existing manual overrides; authoritative for UI and apply. */
  manual?: { sharedMax?: number[]; pact?: { max: number; level: number } };
  nonCastingClasses: Array<{
    rowId: string;
    className: string;
    classLevel: number;
    reason: 'no-progression' | 'not-yet-gained';
  }>;
  shared: SharedSpellSlots;
  pactPools: PactPoolResult[];
  totalLevel: number;
  proficiencyBonus: number;
  warnings: string[];
}

export interface ClassHitDicePool {
  rowId: string;
  classKey: string;
  className: string;
  die: number;
  total: number;
  used: number;
  warnings: string[];
}

export interface HitDiceSummary {
  perClass: ClassHitDicePool[];
  byDie: HitDice[];
  warnings: string[];
}

export interface ClassFeatureSelection {
  rowId: string;
  className: string;
  classLevel: number;
  subclassShortName?: string;
  subclassFetch: { className: string; classSource: string; subclassShortName: string } | null;
  baseFeatures: ClassFeature[];
  subclassFeatures: ClassFeature[];
  warnings: string[];
}

export interface FeatureSelection {
  byClass: ClassFeatureSelection[];
  all: ClassFeature[];
  /** Non-stacking display summary only; `all` still contains every earned row. */
  suppressed: ClassFeature[];
  groupByLevel: Record<number, ClassFeature[]>;
  warnings: string[];
}

export type AbilityRequirementNode =
  | { kind: 'all'; children: AbilityRequirementNode[] }
  | { kind: 'any'; children: AbilityRequirementNode[] }
  | { kind: 'ability'; ability: AbilityKey; minimum: number };

export interface RequirementParseResult {
  requirement: AbilityRequirementNode | null;
  warnings: string[];
}

export interface PrerequisiteAdvisory {
  rowId: string;
  className: string;
  edition: Character['edition'];
  requirements: AbilityRequirementNode | null;
  source: 'catalog' | 'advisory-fallback' | 'manual' | 'unknown';
  satisfied: boolean | null;
  summary: string;
  missing: AbilityKey[];
  warnings: string[];
}

export interface GainedProficiencySet {
  rowId: string;
  className: string;
  armor: string[];
  weapons: string[];
  tools: string[];
  skills: Array<{ from: Skill[]; count: number }>;
  warnings: string[];
}

export interface MulticlassProficiencyResult {
  gained: GainedProficiencySet[];
  startingSavingThrowsPreserved: true;
  warnings: string[];
}

export interface DefenseClassChoice {
  rowId: string;
  className: string;
  ability: 'con' | 'wis';
  allowsShield: boolean;
}

export interface AcSuggestion {
  ac: number;
  source: 'manual' | 'unarmored' | 'none';
  defense?: DefenseClassChoice;
  warnings: string[];
}

export interface MulticlassAnalysis {
  edition: Character['edition'];
  totalLevel: number;
  proficiencyBonus: number;
  classProfiles: ClassSpellProfile[];
  spellcasting: MulticlassSpellcastingResult;
  hitDice: HitDiceSummary;
  prerequisites: PrerequisiteAdvisory[];
  gainedProficiencies: MulticlassProficiencyResult;
  features: FeatureSelection;
  unarmoredDefense: DefenseClassChoice | null;
  levelMismatch?: { characterLevel: number; classLevelTotal: number };
  warnings: string[];
  requiresManualSupport: boolean;
}

export interface MulticlassApplyOptions {
  hitDice?: boolean;
  spellSlots?: boolean;
  /** Required before writing derived slots when total class level exceeds 20. */
  force?: boolean;
}

export interface MulticlassApplyResult {
  patch: Pick<Partial<Character>, 'hitDice' | 'spellSlots'>;
  skipped: string[];
  warnings: string[];
}

