import type { Character } from '@/types';
import type {
  MulticlassAnalysis,
  MulticlassCatalog,
  MulticlassCharacterInput,
} from './types';
import { resolveClassRows } from './catalog';
import { computeClassProfiles } from './profiles';
import { computeClassTotals, computeSpellcasting } from './spellcasting';
import { summarizeHitDice } from './hit-dice';
import { advisoryPrerequisites } from './prerequisites';
import { multiclassGainedProficiencies } from './proficiencies';
import { selectClassFeatures } from './features';
import { resolveUnarmoredDefense } from './armor';
import { uniqueWarnings } from './validation';
import { readManualSpellOverrides } from './manual';

/**
 * Pure multiclass analysis. Reads catalog metadata plus optional row overrides;
 * never mutates the character, normalizes levels, or writes any storage.
 */
export function analyzeMulticlass(
  character: MulticlassCharacterInput,
  catalog: MulticlassCatalog,
  options: { edition?: Character['edition'] } = {},
): MulticlassAnalysis {
  const edition = options.edition ?? character.edition ?? 'one';
  const rows = resolveClassRows(character.classes, catalog, edition);
  const totals = computeClassTotals(rows, character.level);
  const classProfiles = computeClassProfiles(rows, totals.totalLevel, character.abilities);
  const spellcasting = computeSpellcasting(rows, classProfiles, totals);
  const manual = readManualSpellOverrides(character.spellSlots);
  if (manual.sharedMax || manual.pact) spellcasting.manual = manual;
  const hitDice = summarizeHitDice(rows);
  const prerequisites = advisoryPrerequisites(character.classes, catalog, character.abilities, edition);
  const gainedProficiencies = multiclassGainedProficiencies(character.classes, catalog, { edition });
  const featureRows = rows.map((resolved) => ({
    ...resolved.row,
    classSource: resolved.row.classSource ?? resolved.classSource,
  }));
  const features = selectClassFeatures(
    featureRows,
    catalog.features ?? [],
    catalog.subclasses ?? [],
    catalog.classes,
  );
  const unarmoredDefense = resolveUnarmoredDefense(character.classes);
  const warnings = uniqueWarnings([
    ...totals.warnings,
    ...spellcasting.warnings,
    ...hitDice.warnings,
    ...prerequisites.flatMap((entry) => entry.warnings),
    ...gainedProficiencies.warnings,
    ...features.warnings,
  ]);

  const analysis: MulticlassAnalysis = {
    edition,
    totalLevel: totals.totalLevel,
    proficiencyBonus: totals.proficiencyBonus,
    classProfiles,
    spellcasting,
    hitDice,
    prerequisites,
    gainedProficiencies,
    features,
    unarmoredDefense,
    warnings,
    requiresManualSupport: totals.requiresManualSupport,
  };
  if (
    character.level !== undefined &&
    character.level !== totals.totalLevel
  ) {
    analysis.levelMismatch = {
      characterLevel: character.level,
      classLevelTotal: totals.totalLevel,
    };
  }
  return analysis;
}
