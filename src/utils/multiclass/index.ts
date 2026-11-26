/**
 * Pure multiclass domain API for the websheet preview.
 *
 * `analyzeMulticlass` returns class profiles, shared/Pact spellcasting,
 * hit-dice pools, features, prerequisites, proficiencies and AC suggestions.
 * `applyMulticlassDerived` returns a narrow patch for hit dice and spell slots
 * only; it never rewrites levels, HP, spells, resources or manual data.
 */
export type * from './types';
export { analyzeMulticlass } from './analysis';
export { applyMulticlassDerived } from './apply';
export {
  classRowKey,
  MulticlassValidationError,
  sumClassLevels,
  validateClassRows,
} from './validation';
export { findClassDef, findSubclass, resolveClassRows } from './catalog';
export { KNOWN_SUBCLASS_CASTERS, resolveCasting } from './casting';
export { computeClassProfiles } from './profiles';
export { computeClassTotals, computeSpellcasting } from './spellcasting';
export { computePactPools, parsePactTable } from './pact';
export type { PactTable } from './pact';
export {
  applyHitDiceByDie,
  applyHitDicePerClass,
  summarizeHitDice,
} from './hit-dice';
export {
  dedupeNonStackingFeatures,
  groupFeaturesByLevel,
  selectClassFeatures,
} from './features';
export {
  advisoryPrerequisites,
  parseMulticlassRequirement,
} from './prerequisites';
export { multiclassGainedProficiencies } from './proficiencies';
export { resolveUnarmoredDefense, suggestUnarmoredAc } from './armor';
export { assignSpellOrigin, spellClassKey } from './spells';
export { readManualSpellOverrides } from './manual';
export type { ManualSpellOverrides } from './manual';
